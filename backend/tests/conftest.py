from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from app.main import create_app

BACKEND = Path(__file__).resolve().parents[1]
HEADERS = {"X-Wealth-Request": "1"}
PASSWORD = "example-test-password"


@pytest.fixture()
def app(tmp_path, monkeypatch):
    url = f"sqlite:///{(tmp_path / 'test.sqlite3').as_posix()}"
    monkeypatch.setattr("app.config.DATABASE_URL", url)
    monkeypatch.setattr("app.config.BACKUP_DIR", tmp_path / "backups")
    monkeypatch.setenv("SQLITE_PASSWORD", "test SQLite password '带引号'")
    monkeypatch.delenv("SETUP_TOKEN", raising=False)
    command.upgrade(Config(str(BACKEND / "alembic.ini")), "head")
    instance = create_app(url)
    yield instance
    instance.state.engine.dispose()


@pytest.fixture()
def admin(app):
    with TestClient(app, headers=HEADERS) as client:
        result = client.post("/api/auth/setup", json={
            "username": "owner", "password": PASSWORD, "display_name": "Owner",
        })
        assert result.status_code == 201, result.text
        yield client
