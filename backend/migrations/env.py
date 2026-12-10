from alembic import context
from alembic.util import CommandError

from app.bootstrap import CredentialSetupError, prepare_sqlite_password
from app.config import DATABASE_URL
from app.db import build_engine
from app.models import Base


if context.is_offline_mode():
    context.configure(url=DATABASE_URL, target_metadata=Base.metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()
else:
    try:
        prepare_sqlite_password(DATABASE_URL)
    except CredentialSetupError as error:
        raise CommandError(str(error)) from error
    engine = build_engine(DATABASE_URL)
    try:
        with engine.begin() as connection:
            sqlite = engine.dialect.name == "sqlite"
            if sqlite:
                # Batch migrations rebuild tables referenced by other tables.
                connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
                connection.exec_driver_sql("BEGIN IMMEDIATE")
            context.configure(connection=connection, target_metadata=Base.metadata, render_as_batch=sqlite)
            context.run_migrations()
            if sqlite and connection.exec_driver_sql("PRAGMA foreign_key_check").first():
                raise RuntimeError("Migration left invalid foreign key references")
    finally:
        engine.dispose()
