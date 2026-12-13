import os
from pathlib import Path
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.schema import CreateSchema, DropSchema

from app.db import database_target
from app.main import create_app

BACKEND = Path(__file__).resolve().parents[1]
HEADERS = {"X-Wealth-Request": "1"}
PASSWORD = "example-test-password"
SQLITE_PASSWORD = "test SQLite password '带引号'"


@pytest.fixture(autouse=True)
def isolate_migration_url(monkeypatch, tmp_path):
    monkeypatch.setattr("app.config.BACKUP_DIR", tmp_path / "backups")
    monkeypatch.delenv("MIGRATION_DATABASE_URL", raising=False)


@pytest.fixture()
def env_file(tmp_path, monkeypatch):
    path = tmp_path / ".env"
    monkeypatch.setattr("app.config.ENV_FILE", path)
    return path


@pytest.fixture()
def sqlite_encryption(request, monkeypatch):
    enabled = getattr(request, "param", True)
    monkeypatch.setattr("app.config.SQLITE_ENCRYPTION", enabled)
    if enabled:
        monkeypatch.setenv("SQLITE_PASSWORD", SQLITE_PASSWORD)
    else:
        monkeypatch.delenv("SQLITE_PASSWORD", raising=False)
    return enabled


@pytest.fixture()
def database_url(request, tmp_path):
    server_url = os.getenv("WEALTH_WALLET_TEST_DATABASE_URL")
    if not server_url or request.node.get_closest_marker("sqlite_only"):
        yield f"sqlite:///{(tmp_path / 'test.sqlite3').as_posix()}"
        return

    target = database_target(server_url)
    name = f"wallet_test_{uuid4().hex}"
    assert target.get_backend_name() in ("mysql", "postgresql")
    engine = create_engine(target, isolation_level="AUTOCOMMIT")
    try:
        with engine.connect() as connection:
            if target.get_backend_name() == "postgresql":
                connection.execute(CreateSchema(name))
                test_url = target.update_query_dict({"options": f"-csearch_path={name}"})
            else:
                connection.exec_driver_sql(f"CREATE DATABASE {name}")
                test_url = target.set(database=name)
            try:
                yield test_url.render_as_string(hide_password=False)
            finally:
                if target.get_backend_name() == "postgresql":
                    connection.execute(DropSchema(name, cascade=True))
                else:
                    connection.exec_driver_sql(f"DROP DATABASE {name}")
    finally:
        engine.dispose()


@pytest.fixture()
def app(database_url, tmp_path, monkeypatch, sqlite_encryption, env_file):
    url = database_url
    monkeypatch.setattr("app.config.DATABASE_URL", url)
    monkeypatch.setattr("app.config.BACKUP_DIR", tmp_path / "backups")
    monkeypatch.setenv("ADMIN_PASSWORD", PASSWORD)
    command.upgrade(Config(str(BACKEND / "alembic.ini")), "head")
    instance = create_app(url)
    yield instance
    instance.state.engine.dispose()


@pytest.fixture()
def admin(app):
    with TestClient(app, headers=HEADERS) as client:
        result = client.post("/api/auth/login", json={
            "username": "admin", "password": PASSWORD,
        })
        assert result.status_code == 200, result.text
        yield client
