"""Runs only inside the backend venv, with the same SQLCipher configuration."""
import json
import sys
from contextlib import closing
from pathlib import Path

from app.db import connect_sqlite
from app.maintenance import backup, read_only_uri, restore, validate

schema = json.loads(Path("../../shared/schemas/database.json").read_text(encoding="utf8"))


def inspect(path):
    with closing(connect_sqlite(read_only_uri(path), uri=True)) as db:
        if validate(db) != [(schema["head"],)]:
            raise ValueError("Unsupported alembic_version. Migrate a separate copy first")
        tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if not tables.issuperset(schema["tables"]):
            raise ValueError("Missing wallet tables")
        return dict(schema=schema["head"], sqlite=db.execute("SELECT sqlite_version()").fetchone()[0],
                    user_version=db.execute("PRAGMA user_version").fetchone()[0])


action, database, *args = sys.argv[1:]
db = Path(database)
if action == "check":
    print(json.dumps(inspect(db)))
elif action == "backup":
    print(backup(db, Path(args[0])))
elif action == "recover":
    source, directory = map(Path, args)
    inspect(source)
    if db.exists():
        print(restore(db, source, directory))
    else:
        if any(Path(database + suffix).exists() for suffix in ("-wal", "-shm", "-journal")):
            raise ValueError("Found SQLite sidecars. Inspect local storage before recovery")
        stage = backup(source, directory)
        with closing(connect_sqlite(stage)) as target:
            target.execute("DELETE FROM sessions")
            target.execute("DELETE FROM login_limits")
            target.commit()
            validate(target)
        stage.rename(db)
