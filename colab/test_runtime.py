"""Local integration tests. No real Drive, credentials or user databases."""
import json
import re
import secrets
import socket
import subprocess as sp
import tempfile
import time
import unittest
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch

import requests

from .analysis import Client, history, parameters
from .bootstrap import ROOT, Wallet, storage


class Notebook(unittest.TestCase):
    def test_cells(self):
        doc = json.loads((ROOT / "colab.ipynb").read_text(encoding="utf8"))
        self.assertEqual(doc["nbformat"], 4)
        for cell in doc["cells"]:
            if cell["cell_type"] == "code":
                self.assertFalse(cell["outputs"])
                self.assertIsNone(cell["execution_count"])
                compile("".join(cell["source"]), "cell", "exec")
        self.assertNotRegex(json.dumps(doc), r"gh[pousr]_|github_pat_|https://[^/ ]+@github")
        with patch("colab.bootstrap.enabled", return_value=False):
            self.assertEqual(storage(ROOT), ROOT / "backups")

    def test_git(self):
        doc = json.loads((ROOT / "colab.ipynb").read_text(encoding="utf8"))
        source = "".join(doc["cells"][2]["source"])
        with tempfile.TemporaryDirectory() as tmp:
            origin = Path(tmp) / "origin"
            clone = Path(tmp) / "clone"
            def git(*args):
                return sp.check_output(["git", *args]).decode().strip()
            git("clone", "--bare", "--shared", ROOT, origin)
            head = git("rev-parse", "HEAD")
            parent = git("rev-parse", "HEAD~1")
            git("-C", origin, "update-ref", "refs/heads/main", parent)
            source = source.replace('"/content/wealth-wallet"', repr(str(clone)))
            source = source.replace('f"https://github.com/{REPO}.git"', repr(origin.as_posix()))
            ns = {}
            exec(source.split("if str(ROOT)")[0], ns)
            self.assertEqual(git("-C", clone, "rev-parse", "HEAD"), parent)
            git("-C", origin, "update-ref", "refs/heads/main", head)
            ns["checkout"](True)
            self.assertEqual(git("-C", clone, "rev-parse", "HEAD"), head)
            (clone / "sample").write_text("local")
            with self.assertRaises(RuntimeError):
                ns["checkout"](True)


class Integration(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)
        self.key = secrets.token_hex(24)
        self.password = secrets.token_hex(20)

    def wallet(self, name, backend="python"):
        w = Wallet(self.path / name, self.path / "cloud", backend, password=self.password, key=self.key)
        self.addCleanup(w.shutdown)
        w.run("prepare")
        w.initialize()
        self.addCleanup(w.archive.cancel)
        return w

    def test_roundtrip(self):
        w = self.wallet("first")
        w.initialize()
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", w.port))
            with self.assertRaisesRegex(RuntimeError, "occupied"):
                w.start()
        w.start()
        proc = w.process
        w.start()
        self.assertIs(proc, w.process)
        url = w.url.removesuffix("/api")
        page = requests.get(url + "/accounts", timeout=5).text
        asset = re.search(r'src="(/assets/[^"]+\.js)"', page)[1]
        self.assertTrue(requests.get(url + asset, timeout=5).ok)
        c = Client(w)
        with self.assertRaisesRegex(RuntimeError, "401"):
            c.report()
        c.login("admin", self.password)
        c.request("POST", "/ledgers", json={"name": "Test"})
        c.request("POST", "/accounts", json={"ledger_id": 1, "name": "Cash"})
        c.request("POST", "/snapshots", json=dict(account_id=1, currency="CNY",
                  snapshot_date="2025-04-05", balance="321.09"))
        templates = json.loads(sp.check_output(["node", "--input-type=module", "-e",
            "import {workspaces} from './scripts/workspaces.mjs'; console.log(JSON.stringify(workspaces()))"], cwd=ROOT))
        c.request("PUT", "/analysis-templates", json=dict(revision=0, items=templates))
        query = templates[0]["query"]
        self.assertEqual(parameters(w, query, "2024-02-29")["start"], "2023-02-28")
        self.assertEqual(parameters(w, query, "2025-03-01")["start"], "2024-03-01")
        result = c.report("0001")
        self.assertEqual(history(result)[-1]["assets"], Decimal("321.09"))
        self.assertEqual(c.snapshots()[0]["balance"], result["assets"])
        book = c.export().read_bytes()
        self.assertTrue(book.startswith(b"PK"))
        snapshot = w.archive.save()
        self.assertFalse((w.backups / snapshot).read_bytes().startswith(b"SQLite format"))
        w.keep = 2
        w.archive.schedule(.1)
        for _ in range(150):
            if len(w.archive.list()) >= 2:
                break
            time.sleep(.1)
        w.archive.cancel()
        self.assertEqual(len(w.archive.list()), 2)
        snapshot = w.archive.list()[-1]
        w.archive.save()
        self.assertEqual(len(w.archive.list()), 2)
        w.shutdown()  # simulate losing changes after the last successful backup
        other = self.wallet("second", "node")
        self.assertEqual(w.archive.heads(w.archive.records()), {other.archive.cursor.read_text()})
        other.start()
        client = Client(other)
        client.login("admin", self.password)
        self.assertEqual(client.templates(), templates)
        self.assertEqual(client.report("0001")["assets"], result["assets"])
        self.assertTrue(other.stop())
        with self.assertRaises(RuntimeError):
            w.archive.recover(snapshot)
        before = w.archive.recover(snapshot, confirm=True)
        self.assertTrue(Path(before).exists())
        with self.assertWarnsRegex(UserWarning, "conflict"):
            w.archive.save()
        with self.assertRaisesRegex(ValueError, "conflict"):
            w.archive.recover(confirm=True)
        (w.backups / snapshot).write_bytes(b"bad")
        with self.assertRaisesRegex(ValueError, "checksum"):
            w.archive.recover(snapshot, confirm=True)
        w.archive.check(w.db)
        self.path = self.path / "empty"
        empty = self.wallet("third", "node")
        empty.start()
        importer = Client(empty)
        importer.login("admin", self.password)
        self.assertFalse(importer.exchange(book)["errors"])
        self.assertEqual(importer.snapshots(), [])
        self.assertTrue(importer.exchange(book, commit=True)["saved"])
        with self.assertRaisesRegex(ValueError, "Preview"):
            importer.exchange(book, commit=True)
        self.assertEqual(importer.snapshots()[0]["balance"], "321.09")
        self.assertEqual(importer.templates(), templates)
        empty.stop()
