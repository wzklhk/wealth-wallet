import os
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from alembic.util import CommandError
from dotenv import dotenv_values
from sqlalchemy.exc import OperationalError

from app.db import SQLITE_ERRORS, connect_sqlite
from app.maintenance import convert, restore
from conftest import BACKEND, SQLITE_PASSWORD

pytestmark = pytest.mark.sqlite_only


def test_first_migration_saves_password_and_existing_file_requires_it(tmp_path, env_file, sqlite_encryption, monkeypatch):
    database = tmp_path / "wallet.sqlite3"
    monkeypatch.setattr("app.config.DATABASE_URL", f"sqlite:///{database.as_posix()}")
    monkeypatch.delenv("SQLITE_PASSWORD")
    env_file.write_text("APP_NAME=Test wallet\nSQLITE_PASSWORD=\n", encoding="utf-8")
    migration = Config(str(BACKEND / "alembic.ini"))

    command.upgrade(migration, "head")
    settings = dotenv_values(env_file)
    password = settings["SQLITE_PASSWORD"]
    assert password and password == os.environ["SQLITE_PASSWORD"]
    assert settings["APP_NAME"] == "Test wallet"
    assert not database.read_bytes().startswith(b"SQLite format 3\x00")

    monkeypatch.delenv("SQLITE_PASSWORD")
    command.upgrade(migration, "head")
    assert dotenv_values(env_file)["SQLITE_PASSWORD"] == password

    env_file.write_text("APP_NAME=Test wallet\n", encoding="utf-8")
    monkeypatch.delenv("SQLITE_PASSWORD")
    before = database.read_bytes()
    with pytest.raises(CommandError, match="original SQLITE_PASSWORD"):
        command.upgrade(migration, "head")
    assert database.read_bytes() == before
    assert "SQLITE_PASSWORD" not in dotenv_values(env_file)


@pytest.mark.parametrize("sqlite_encryption", [False], indirect=True)
def test_plaintext_migration_skips_password_and_enabling_encryption_reports_conversion(
    tmp_path, env_file, sqlite_encryption, monkeypatch,
):
    database = tmp_path / "wallet.sqlite3"
    monkeypatch.setattr("app.config.DATABASE_URL", f"sqlite:///{database.as_posix()}")
    migration = Config(str(BACKEND / "alembic.ini"))
    command.upgrade(migration, "head")
    assert database.read_bytes().startswith(b"SQLite format 3\x00")
    assert not env_file.exists()

    monkeypatch.setattr("app.config.SQLITE_ENCRYPTION", True)
    with pytest.raises(CommandError, match="app.maintenance encrypt"):
        command.upgrade(migration, "head")
    assert not env_file.exists()


def test_encrypted_database_requires_correct_password(app, monkeypatch):
    engine = app.state.engine
    installed = Path(engine.url.database)
    with closing(sqlite3.connect(installed)) as db, pytest.raises(sqlite3.DatabaseError):
        db.execute("SELECT name FROM sqlite_schema").fetchall()

    with monkeypatch.context() as settings:
        settings.delenv("SQLITE_PASSWORD")
        with pytest.raises(OperationalError, match="Set SQLITE_PASSWORD"):
            engine.connect()
        settings.setenv("SQLITE_PASSWORD", "incorrect password")
        with pytest.raises(OperationalError, match="Check SQLITE_PASSWORD"):
            engine.connect()
    with engine.connect() as db:
        assert db.exec_driver_sql("SELECT version_num FROM alembic_version").scalar()


def test_conversion_round_trip_preserves_source_and_data(tmp_path, monkeypatch):
    plaintext = tmp_path / "old wallet.sqlite3"
    encrypted = tmp_path / "encrypted wallet.sqlite3"
    decrypted = tmp_path / "decrypted wallet.sqlite3"
    monkeypatch.setenv("SQLITE_PASSWORD", SQLITE_PASSWORD)
    with closing(sqlite3.connect(plaintext)) as db:
        db.executescript("""
            CREATE TABLE alembic_version (version_num TEXT PRIMARY KEY);
            INSERT INTO alembic_version VALUES ('0002');
            CREATE TABLE ledgers (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
            INSERT INTO ledgers VALUES (42, 'Archive');
            PRAGMA user_version=7;
            PRAGMA application_id=12345;
        """)
    original = plaintext.read_bytes()

    convert(plaintext, encrypted, encrypt=True)
    cipher_copy = encrypted.read_bytes()
    assert not cipher_copy.startswith(b"SQLite format 3\x00")
    convert(encrypted, decrypted, encrypt=False)
    with pytest.raises(FileExistsError):
        convert(encrypted, plaintext, encrypt=False)
    assert plaintext.read_bytes() == original
    assert encrypted.read_bytes() == cipher_copy

    for path, is_encrypted in ((encrypted, True), (decrypted, False)):
        with closing(connect_sqlite(path, encrypted=is_encrypted)) as db:
            assert db.execute("SELECT * FROM ledgers").fetchall() == [(42, "Archive")]
            assert db.execute("SELECT version_num FROM alembic_version").fetchone() == ("0002",)
            assert db.execute("PRAGMA user_version").fetchone() == (7,)
            assert db.execute("PRAGMA application_id").fetchone() == (12345,)


def test_restore_rejects_plaintext_without_changes(app, tmp_path):
    installed = Path(app.state.engine.url.database)
    original = installed.read_bytes()
    plaintext = tmp_path / "plaintext.sqlite3"
    backups = tmp_path / "backups"
    convert(installed, plaintext, encrypt=False)

    with pytest.raises(SQLITE_ERRORS, match="Cannot open encrypted SQLite"):
        restore(installed, plaintext, backups)

    assert installed.read_bytes() == original
    assert not list(backups.iterdir())
