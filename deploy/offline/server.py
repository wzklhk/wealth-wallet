"""Production entry. Run with -I -S -B, never resolve packages from site or cwd."""
import json
import os
import platform
import sys
import sysconfig
from pathlib import Path

app = Path(__file__).resolve().parent
info = json.loads((app / "build.json").read_text("utf-8"))
machine = sysconfig.get_platform().split("-")[-1].lower()
arch = {"amd64": "x64", "x86_64": "x64", "aarch64": "arm64"}.get(machine, machine)
if (sys.implementation.name != "cpython" or sys.platform != info["platform"] or arch != info["arch"]
        or sys.maxsize < 2**32 or platform.python_version_tuple()[:2] != tuple(info["runtime"].split(".")[:2])):
    sys.exit(f"Incompatible runtime. Expected CPython {info['runtime']} {info['platform']}/{info['arch']}")
if not (app / "dist/server/index.html").is_file():
    sys.exit("Missing web build. Re-extract the package.")
backend = app / "backend/python"
sys.path[:0] = [str(backend), str(app / "packages")]
from dotenv.parser import parse_stream

state = Path(os.environ.get("WEALTH_WALLET_STATE_ROOT", app.parent))
file = state / os.environ.get("WEALTH_WALLET_ENV_FILE", "config/wallet.env")
if "WEALTH_WALLET_STATE_ROOT" not in os.environ:
    if not file.is_file():
        sys.exit("Copy config/wallet.env.example to config/wallet.env before first start")
    with file.open(encoding="utf-8-sig") as stream:
        if any(item.error for item in parse_stream(stream)):
            sys.exit("Invalid config/wallet.env line")
os.environ.update(WEALTH_WALLET_STATE_ROOT=str(state), WEALTH_WALLET_ENV_FILE=str(file),
                  WEALTH_WALLET_SERVE_WEB="1")
from app import config
from alembic import command
from alembic.config import Config
from app.start import main

port = os.environ.get("BACKEND_PORT", "8000")
if not port.isdecimal() or not 1 <= int(port) <= 65535:
    sys.exit("Invalid BACKEND_PORT")
migration = os.getenv("MIGRATION_DATABASE_URL")
if migration and config.DATABASE_URL.startswith("sqlite:") and migration != os.getenv("DATABASE_URL"):
    sys.exit("Use the same SQLite DATABASE_URL for migration")
command.upgrade(Config(str(backend / "alembic.ini")), "head")
if os.environ.get("WEALTH_WALLET_SUPERVISED") == "1" and "--supervised" not in sys.argv:
    sys.argv.append("--supervised")
main()
