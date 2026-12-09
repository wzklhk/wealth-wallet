import os
from collections.abc import Iterator
from pathlib import Path

from fastapi import Request
from sqlcipher3 import dbapi2 as sqlite
from sqlalchemy import create_engine, event, make_url
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session


def sqlite_password() -> str:
    password = os.getenv("SQLITE_PASSWORD", "")
    if not password.strip() or "\0" in password:
        raise sqlite.OperationalError("Set SQLITE_PASSWORD to a non-blank SQLite encryption password")
    return password


def connect_sqlite(database: str | Path, *, timeout: float = 15, **options) -> sqlite.Connection:
    password = sqlite_password()
    connection = sqlite.connect(database, timeout=timeout, **options)
    try:
        connection.set_key(password)
        connection.execute("PRAGMA temp_store=MEMORY")
        connection.execute("SELECT name FROM sqlite_schema LIMIT 1").fetchone()
    except Exception as error:
        connection.close()
        if getattr(error, "sqlite_errorcode", None) == sqlite.SQLITE_NOTADB:
            raise sqlite.OperationalError(
                "Cannot open SQLite database. Check SQLITE_PASSWORD or convert a plaintext database "
                "with app.maintenance encrypt."
            ) from error
        raise
    return connection


def build_engine(url: str) -> Engine:
    database_url = make_url(url)
    if database_url.get_backend_name() != "sqlite":
        return create_engine(url, pool_pre_ping=True)
    if database_url.database not in (None, "", ":memory:"):
        Path(database_url.database).parent.mkdir(parents=True, exist_ok=True)
    engine = create_engine(database_url.set(drivername="sqlite+pysqlite"), module=sqlite,
                           connect_args={"check_same_thread": False})

    @event.listens_for(engine, "do_connect")
    def unlock_database(dialect, record, args, options):
        return connect_sqlite(*args, **options)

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
