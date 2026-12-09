import argparse
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from sqlcipher3 import dbapi2 as sqlite
from sqlalchemy.engine import URL, make_url

from .config import BACKUP_DIR, DATABASE_URL
from .db import connect_sqlite, sqlite_password


def sqlite_path(url: str | URL) -> Path:
    target = make_url(url)
    if target.get_backend_name() != "sqlite" or not target.database or target.database == ":memory:":
        raise ValueError("SQLite maintenance requires a file database")
    path = Path(target.database).resolve()
    if not path.is_file():
        raise ValueError("Database does not exist")
    return path


def read_only_uri(path: Path) -> str:
    return path.resolve().as_uri() + "?mode=ro"


def validate(connection: sqlite.Connection):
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
        with (closing(connect_sqlite(read_only_uri(database), uri=True)) as source,
              closing(connect_sqlite(destination)) as target):
            source.backup(target)
            validate(target)
        return destination
    except Exception:
        destination.unlink(missing_ok=True)
        raise


def encrypt(database: Path, destination: Path) -> None:
    password = sqlite_password()
    destination = destination.resolve()
    destination.touch(mode=0o600, exist_ok=False)
    try:
        with closing(sqlite.connect(read_only_uri(database), uri=True, timeout=15)) as source:
            source.execute("PRAGMA temp_store=MEMORY")
            version = validate(source)
            source.execute("ATTACH DATABASE ? AS encrypted KEY ?", (str(destination), password))
            source.execute("SELECT sqlcipher_export('encrypted')").fetchone()
            for setting in ("user_version", "application_id"):
                value = source.execute(f"PRAGMA main.{setting}").fetchone()[0]
                source.execute(f"PRAGMA encrypted.{setting}={value}")
            source.execute("DETACH DATABASE encrypted")
        with closing(connect_sqlite(read_only_uri(destination), uri=True)) as target:
            if validate(target) != version:
                raise ValueError("Encrypted database schema version differs from the source")
    except Exception:
        destination.unlink(missing_ok=True)
        raise


def restore(database: Path, source: Path, directory: Path) -> Path:
    if source.resolve() == database.resolve():
        raise ValueError("Select a separate backup file")
    # Stage and validate the replacement before altering the destination database.
    stage = backup(source, directory, "restore-staged")
    try:
        with (closing(connect_sqlite(read_only_uri(database), uri=True)) as installed,
              closing(connect_sqlite(stage)) as replacement):
            if validate(installed) != validate(replacement):
                raise ValueError("Backup schema version differs from the installed database")
            replacement.execute("DELETE FROM sessions")
            replacement.execute("DELETE FROM login_limits")
            replacement.commit()
            before = backup(database, directory, "before-restore")
            with closing(connect_sqlite(database)) as target:
                replacement.backup(target)
                validate(target)
        return before
    finally:
        stage.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description="Manage Wealth Wallet SQLite encryption and backups")
    parser.add_argument("command", choices=("backup", "restore", "encrypt"))
    parser.add_argument("path", nargs="?", type=Path, help="Restore source or encrypted output path")
    parser.add_argument("--confirm", action="store_true", help="Replace all data after stopping the app")
    args = parser.parse_args()
    try:
        database = sqlite_path(DATABASE_URL)
        if args.command == "backup":
            print(backup(database, BACKUP_DIR))
        elif args.command == "encrypt":
            if not args.path:
                parser.error("Stop the app and pass a new path for the encrypted database")
            encrypt(database, args.path)
            print(f"Encrypted copy created at {args.path}. Point DATABASE_URL to this copy.")
        else:
            if not args.confirm or not args.path:
                parser.error("Stop the app and pass a backup path with --confirm")
            before = restore(database, args.path, BACKUP_DIR)
            print(f"Restored successfully. Pre-restore backup: {before}")
    except (ValueError, sqlite.Error, OSError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
