from collections.abc import Iterator
from pathlib import Path

from fastapi import Request
from sqlalchemy import create_engine, event, make_url
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from .config import DATABASE_URL


def build_engine(url: str) -> Engine:
    database_url = make_url(url)
    if database_url.get_backend_name() != "sqlite":
        return create_engine(url, pool_pre_ping=True)
    if database_url.database not in (None, "", ":memory:"):
        Path(database_url.database).parent.mkdir(parents=True, exist_ok=True)
    engine = create_engine(url, connect_args={"check_same_thread": False, "timeout": 15})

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
