import os
import sqlite3
from collections.abc import Iterator
from pathlib import Path

from fastapi import Request
from sqlcipher3 import dbapi2 as sqlcipher
from sqlalchemy import create_engine, event, make_url, text
from sqlalchemy.engine import Engine, URL
from sqlalchemy.orm import Session

from . import config

SQLITE_ERRORS = (sqlite3.Error, sqlcipher.Error)


def sqlite_password() -> str:
    password = os.getenv("SQLITE_PASSWORD", "")
    if not password.strip() or "\0" in password:
        raise sqlcipher.OperationalError(
            "Set SQLITE_PASSWORD to a non-blank SQLite encryption password. "
            "Use the original password for an existing encrypted database."
        )
    return password


def connect_sqlite(database: str | Path, *, encrypted: bool | None = None, timeout: float = 15, **options):
    if encrypted is None:
        encrypted = config.SQLITE_ENCRYPTION
    driver = sqlcipher if encrypted else sqlite3
    password = sqlite_password() if encrypted else None
    connection = driver.connect(database, timeout=timeout, **options)
    try:
        if password is not None:
            connection.set_key(password)
            connection.execute("PRAGMA temp_store=MEMORY")
        connection.execute("SELECT name FROM sqlite_schema LIMIT 1").fetchone()
    except Exception as error:
        connection.close()
        if getattr(error, "sqlite_errorcode", None) == driver.SQLITE_NOTADB:
            if encrypted:
                raise driver.OperationalError(
                    "Cannot open encrypted SQLite database. Check SQLITE_PASSWORD or convert a plaintext file "
                    "with app.maintenance encrypt."
                ) from error
            raise driver.OperationalError(
                "Cannot open plaintext SQLite database. Enable SQLITE_ENCRYPTION for an encrypted file "
                "or convert it with app.maintenance decrypt."
            ) from error
        raise
    return connection


def database_target(url: str) -> URL:
    target = make_url(url)
    match target.drivername:
        case "mysql":
            target = target.set(drivername="mysql+pymysql")
        case "postgresql":
            target = target.set(drivername="postgresql+psycopg")
    if target.get_backend_name() == "mysql" and "charset" not in target.query:
        target = target.update_query_dict({"charset": "utf8mb4"})
    return target


def build_engine(url: str) -> Engine:
    database_url = database_target(url)
    backend = database_url.get_backend_name()
    if backend in ("mysql", "postgresql"):
        options = {}
        if backend == "mysql" and os.getenv("MYSQL_SSL_CA"):
            options["ssl_ca"] = str(config.local_path(os.environ["MYSQL_SSL_CA"]))
            options["ssl_verify_cert"] = options["ssl_verify_identity"] = True
        if backend == "mysql" and os.getenv("MYSQL_SERVER_PUBLIC_KEY"):
            options["server_public_key"] = config.local_path(os.environ["MYSQL_SERVER_PUBLIC_KEY"]).read_bytes()
        return create_engine(database_url, pool_pre_ping=True, isolation_level="READ COMMITTED", connect_args=options)
    if backend != "sqlite":
        raise ValueError("DATABASE_URL must select SQLite, MySQL or PostgreSQL")
    if database_url.database not in (None, "", ":memory:"):
        Path(database_url.database).parent.mkdir(parents=True, exist_ok=True)
    encrypted = config.SQLITE_ENCRYPTION
    engine = create_engine(database_url.set(drivername="sqlite+pysqlite"),
                           module=sqlcipher if encrypted else sqlite3,
                           connect_args={"check_same_thread": False})

    @event.listens_for(engine, "do_connect")
    def open_database(dialect, record, args, options):
        return connect_sqlite(*args, encrypted=encrypted, **options)

    @event.listens_for(engine, "connect")
    def enable_foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    return engine


def begin_write(db: Session) -> None:
    if db.bind.dialect.name == "sqlite":
        db.connection().exec_driver_sql("BEGIN IMMEDIATE")
    else:
        # The single Alembic version row serializes writers across app processes.
        # Acquire it before reading business data so permission and balance checks see prior writes.
        db.execute(text("SELECT version_num FROM alembic_version FOR UPDATE")).scalar_one()


def get_db(request: Request) -> Iterator[Session]:
    with Session(request.app.state.engine, expire_on_commit=False) as db:
        if request.method in ("POST", "PATCH", "PUT", "DELETE"):
            begin_write(db)
        elif db.bind.dialect.name == "sqlite":
            db.connection().exec_driver_sql("BEGIN")
        else:
            db.connection(execution_options={"isolation_level": "REPEATABLE READ"})
        yield db
