"""Opt-in clean install check. Requires access to npm and PyPI."""
import os
import secrets
import shutil
import subprocess as sp
import tempfile
from pathlib import Path

from .bootstrap import ROOT


def main():
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        files = sp.check_output(["git", "ls-files", "-z", "frontend", "backend/python", "scripts", "shared"],
                                cwd=ROOT).decode().split("\0")
        for name in filter(None, files):
            path = root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, path)
        env = dict(os.environ, APP_RUNTIME="colab", APP_MODE="server", BACKEND_TYPE="python",
                   DATABASE_URL="sqlite:///./data/test.db", MIGRATION_DATABASE_URL="",
                   SQLITE_PASSWORD=secrets.token_hex(), ADMIN_PASSWORD=secrets.token_hex(),
                   WEALTH_WALLET_ENV_FILE=str(root / ".env"), SQLITE_ENCRYPTION="true")
        (root / "data").mkdir()
        for command in ("prepare", "migrate", "prepare", "migrate"):
            sp.run(["node", "scripts/run.mjs", command], cwd=root, env=env, check=True)
        assert (root / "data/test.db").stat().st_size > 0
        print("Fresh install and repeat migration OK")


if __name__ == "__main__":
    main()
