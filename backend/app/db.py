import os
import sqlite3
from collections.abc import Iterator
from pathlib import Path

from fastapi import Request
from sqlcipher3 import dbapi2 as sqlcipher
from sqlalchemy import create_engine, event, make_url
from sqlalchemy.engine import Engine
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


def build_engine(url: str) -> Engine:
    database_url = make_url(url)
    if database_url.get_backend_name() != "sqlite":
        return create_engine(url, pool_pre_ping=True)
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


def get_db(request: Request) -> Iterator[Session]:
    with Session(request.app.state.engine, expire_on_commit=False) as db:
        if db.bind.dialect.name == "sqlite":
            writing = request.method in ("POST", "PATCH", "PUT", "DELETE")
            db.connection().exec_driver_sql("BEGIN IMMEDIATE" if writing else "BEGIN")
        yield db
