from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from app.main import create_app

BACKEND = Path(__file__).resolve().parents[1]
HEADERS = {"X-Wealth-Request": "1"}
PASSWORD = "example-test-password"
SQLITE_PASSWORD = "test SQLite password '带引号'"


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
def app(tmp_path, monkeypatch, sqlite_encryption, env_file):
    url = f"sqlite:///{(tmp_path / 'test.sqlite3').as_posix()}"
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
