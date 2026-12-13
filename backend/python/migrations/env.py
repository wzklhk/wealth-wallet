import os

from alembic import context
from alembic.util import CommandError
from sqlalchemy.exc import OperationalError

from app.bootstrap import CredentialSetupError, prepare_sqlite_password
from app.config import DATABASE_URL, ROOT, BACKUP_DIR, local_path
from app.maintenance import backup
from pathlib import Path
import json
from app.db import build_engine, database_target
from app.models import Base


database_url = os.getenv("MIGRATION_DATABASE_URL") or DATABASE_URL
if database_url.startswith("sqlite:///") and not database_url.endswith(":memory:"):
    database_url = "sqlite:///" + local_path(database_url[10:]).as_posix()
schema = json.loads((ROOT / "shared/schemas/database.json").read_text(encoding="utf-8"))
if context.script.get_current_head() != schema["head"]:
    raise CommandError("Migration head does not match shared schema")


if context.is_offline_mode():
    context.configure(url=database_target(database_url), target_metadata=Base.metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()
else:
    try:
        prepare_sqlite_password(database_url)
    except CredentialSetupError as error:
        raise CommandError(str(error)) from error
    engine = build_engine(database_url)
    try:
        with engine.begin() as connection:
            sqlite = engine.dialect.name == "sqlite"
            if sqlite:
                exists = connection.exec_driver_sql(
                    "SELECT name FROM sqlite_schema WHERE name='alembic_version'"
                ).first()
                if exists:
                    versions = connection.exec_driver_sql("SELECT version_num FROM alembic_version").scalars().all()
                    if len(versions) > 1 or any(v not in schema["revisions"] for v in versions):
                        raise CommandError("Unsupported database version")
                    if versions and versions != [schema["head"]]:
                        print("Pre-migration backup", backup(Path(engine.url.database), BACKUP_DIR, "before-upgrade"))
                # Batch migrations rebuild tables referenced by other tables.
                connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
                connection.exec_driver_sql("BEGIN IMMEDIATE")
            elif engine.dialect.name == "mysql":
                # The Alembic version table also needs transactional row locks.
                connection.exec_driver_sql("SET SESSION default_storage_engine = InnoDB")
            context.configure(connection=connection, target_metadata=Base.metadata, render_as_batch=sqlite)
            context.run_migrations()
            if sqlite and connection.exec_driver_sql("PRAGMA foreign_key_check").first():
                raise RuntimeError("Migration left invalid foreign key references")
    except OperationalError as error:
        if engine.dialect.name == "mysql" and error.orig.args[:1] == (1142,):
            raise CommandError(
                f"MySQL denied a migration statement: {error.orig.args[1]}. "
                "Set MIGRATION_DATABASE_URL to a migration account with schema and data permissions "
                "on the same database as DATABASE_URL."
            ) from None
        raise
    finally:
        engine.dispose()
