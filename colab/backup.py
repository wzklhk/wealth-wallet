"""Append-only backup names, local SQLCipher snapshots, and Drive conflict detection."""
import hashlib
import json
import re
import shutil
import subprocess as sp
import tempfile
import threading
import warnings
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from .bootstrap import PYTHON, ROOT


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


class Archive:
    thread = None
    error = None

    def __init__(self, wallet):
        self.wallet = wallet
        self.folder = wallet.backups
        self.folder.mkdir(parents=True, exist_ok=True)
        self.session = uuid4().hex
        self.cursor = wallet.local / "last-backup"
        self.lock = threading.Lock()
        self.event = threading.Event()

    def worker(self, action, *args):
        result = sp.run([PYTHON, "-m", "colab.sqlite_worker", action, *args],
                        cwd=ROOT / "backend/python", env=dict(self.wallet.env, PYTHONPATH=str(ROOT)),
                        capture_output=True, text=True)
        if result.returncode:
            raise RuntimeError(f"SQLite {action} failed. Check key, schema, disk and integrity. "
                               + (result.stderr.splitlines() or ["Worker failed"])[-1])
        return result.stdout.strip()

    def check(self, path):
        return json.loads(self.worker("check", path))

    def records(self):
        rows = {}
        for path in sorted(self.folder.glob("ww-*.json")):
            if not re.fullmatch(r"ww-\d{8}T\d{12}Z-[a-f0-9]{32}\.json", path.name):
                raise ValueError("Unexpected backup metadata name")
            rows[path.with_suffix(".sqlite3").name] = json.loads(path.read_text())
        return rows

    def list(self):
        return [name for name in self.records() if (self.folder / name).is_file()]

    @staticmethod
    def heads(rows):
        return set(rows) - {row["parent"] for row in rows.values()}

    def save(self):
        with self.lock, tempfile.TemporaryDirectory(dir=self.wallet.local) as tmp:
            snapshot = Path(self.worker("backup", self.wallet.db, tmp))
            now = datetime.now(timezone.utc)
            name = now.strftime("ww-%Y%m%dT%H%M%S%fZ-") + uuid4().hex + ".sqlite3"
            target = self.folder / name
            parent = self.cursor.read_text() if self.cursor.exists() else None
            meta = dict(self.check(snapshot), created=now.isoformat(), session=self.session,
                        parent=parent, sha256=digest(snapshot))
            # Publish metadata last. An interrupted upload is never a restore candidate.
            with snapshot.open("rb") as src, target.open("xb") as dest:
                shutil.copyfileobj(src, dest)
            if digest(target) != meta["sha256"]:
                raise IOError("Backup transfer verification failed")
            with target.with_suffix(".json").open("x") as out:
                json.dump(meta, out)
            self.cursor.write_text(name)
            rows = self.records()
            if self.heads(rows) != {name}:
                warnings.warn("Backup conflict: both histories retained. Inspect and select manually.")
            else:
                # Never prune another writer's files. Keep ancestry even after pruning.
                own = [n for n, row in rows.items() if row["session"] == self.session]
                for old in own[:-self.wallet.keep]:
                    (self.folder / old).unlink(missing_ok=True)
            return name

    def recover(self, source=None, *, confirm=False):
        wallet = self.wallet
        if wallet.running or (wallet.db.exists() and not confirm):
            raise RuntimeError("Stop service and confirm=True before replacing existing data")
        with self.lock, tempfile.TemporaryDirectory(dir=wallet.local) as tmp:
            rows = self.records()
            if source is None:
                if not rows:
                    if any(self.folder.glob("ww-*")):
                        raise ValueError("Incomplete backup. Check Drive sync")
                    return
                heads = self.heads(rows)
                if len(heads) != 1:
                    raise ValueError("Backup conflict. Inspect archive.list() and specify source")
                source, = heads
            meta = rows[source]
            stage = Path(tmp) / "incoming.sqlite3"
            shutil.copyfile(self.folder / source, stage)
            if digest(stage) != meta["sha256"]:
                raise ValueError("Backup checksum mismatch")
            version = self.check(stage)
            if any(version[k] != meta[k] for k in ("schema", "user_version")):
                raise ValueError("Backup version mismatch")
            before = self.worker("recover", wallet.db, stage, wallet.local / "protected")
            self.cursor.write_text(source)
            return before

    def schedule(self, seconds):
        if seconds <= 0:
            raise ValueError("Interval must be positive")
        self.cancel()
        self.event.clear()
        self.error = None

        def loop():
            while not self.event.wait(seconds):
                try:
                    self.save()
                except Exception as error:
                    self.error = error
                    warnings.warn("Automatic backup failed. Check wallet.archive.error")
                    break

        self.thread = threading.Thread(target=loop, daemon=True)
        self.thread.start()

    def cancel(self):
        self.event.set()
        if self.thread:
            self.thread.join()
            self.thread = None
