import argparse
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from sqlalchemy import make_url

from .config import BACKUP_DIR, DATABASE_URL


def sqlite_path(url: str) -> Path:
    target = make_url(url)
    if target.get_backend_name() != "sqlite" or not target.database or target.database == ":memory:":
        raise ValueError("SQLite backup requires a file database")
    path = Path(target.database).resolve()
    if not path.is_file():
        raise ValueError("Database does not exist")
    return path


def read_only(path: Path) -> sqlite3.Connection:
    return sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=15)


def validate(connection: sqlite3.Connection):
    connection.execute("PRAGMA trusted_schema=OFF")
    if connection.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
        raise ValueError("SQLite integrity check failed")
    if connection.execute("PRAGMA foreign_key_check").fetchone():
        raise ValueError("SQLite foreign key check failed")
    return connection.execute("SELECT version_num FROM alembic_version").fetchall()


def backup(database: Path, directory: Path, prefix="wealth-wallet") -> Path:
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    destination = directory / f"{prefix}-{stamp}-{uuid4().hex[:8]}.sqlite3"
    destination.touch(mode=0o600, exist_ok=False)
    try:
        with closing(read_only(database)) as source, closing(sqlite3.connect(destination)) as target:
            source.backup(target)
            validate(target)
        return destination
    except Exception:
        destination.unlink(missing_ok=True)
        raise


def restore(database: Path, source: Path, directory: Path) -> Path:
    if source.resolve() == database.resolve():
        raise ValueError("Select a separate backup file")
    # Stage and validate the replacement before altering the destination database.
    stage = backup(source, directory, "restore-staged")
    try:
        with closing(read_only(database)) as installed, closing(sqlite3.connect(stage)) as replacement:
            if validate(installed) != validate(replacement):
                raise ValueError("Backup schema version differs from the installed database")
            replacement.execute("DELETE FROM sessions")
            replacement.execute("DELETE FROM login_limits")
            replacement.commit()
            before = backup(database, directory, "before-restore")
            with closing(sqlite3.connect(database, timeout=15)) as target:
                replacement.backup(target)
                validate(target)
        return before
    finally:
        stage.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description="Manage offline Wealth Wallet SQLite backups")
    parser.add_argument("command", choices=("backup", "restore"))
    parser.add_argument("source", nargs="?", type=Path)
    parser.add_argument("--confirm", action="store_true", help="Replace all data after stopping the app")
    args = parser.parse_args()
    try:
        database = sqlite_path(DATABASE_URL)
        if args.command == "backup":
            print(backup(database, BACKUP_DIR))
        else:
            if not args.confirm or not args.source:
                parser.error("Stop the app and pass a backup path with --confirm")
            before = restore(database, args.source, BACKUP_DIR)
            print(f"Restored successfully. Pre-restore backup: {before}")
    except (ValueError, sqlite3.Error, OSError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
