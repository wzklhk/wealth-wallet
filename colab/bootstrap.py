"""Notebook orchestration. Keep business commands in scripts/run.mjs."""
import getpass
import hashlib
import os
import platform
import shutil
import socket
import subprocess as sp
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PYTHON = ROOT / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def tools():
    print(platform.system(), platform.machine(), "Python", platform.python_version())
    if sys.version_info < (3, 11):
        raise RuntimeError("Select a Python 3.11+ CPU runtime")
    env = os.environ.copy()

    def version(program):
        try:
            return sp.check_output([program, "--version"], env=env, text=True).strip()
        except (OSError, sp.CalledProcessError):
            return "0.0"

    npm = "npm.cmd" if os.name == "nt" else "npm"
    node = version("node")
    if tuple(map(int, node.lstrip("v").split(".")[:2])) < (22, 13) or version(npm) == "0.0":
        if platform.system() != "Linux" or platform.machine() != "x86_64":
            raise RuntimeError("Install Node 22.13+ and npm")
        name = "node-v24.11.1-linux-x64"
        base = "https://nodejs.org/dist/v24.11.1/"
        cache = ROOT / ".colab"
        cache.mkdir(exist_ok=True)
        if not (cache / name / "bin/npm").exists():
            with tempfile.TemporaryDirectory(dir=cache) as tmp:
                archive = Path(tmp) / (name + ".tar.xz")
                urllib.request.urlretrieve(base + archive.name, archive)
                with urllib.request.urlopen(base + "SHASUMS256.txt", timeout=30) as response:
                    sums = response.read().decode().splitlines()
                if hashlib.sha256(archive.read_bytes()).hexdigest() + "  " + archive.name not in sums:
                    raise RuntimeError("Node archive checksum mismatch. Retry download")
                sp.run(["tar", "-xJf", archive, "-C", tmp], check=True)
                (Path(tmp) / name).rename(cache / name)
        env["PATH"] = str(cache / name / "bin") + os.pathsep + env["PATH"]
    env["NODE"] = shutil.which("node", path=env["PATH"])
    print("Node", sp.check_output([env["NODE"], "-v"], text=True).strip(), "npm", version(npm))
    return env


def enabled(name):
    value = os.getenv(name, "false").lower()
    if value not in ("true", "false"):
        raise ValueError(name + " must be true or false")
    return value == "true"


def storage(local):
    if not enabled("COLAB_DRIVE_ENABLED"):
        print("临时存储，断开可能丢失数据 / Temporary storage")
        return local / "backups"
    from google.colab import drive
    drive.mount("/content/drive")
    drive_root = Path("/content/drive/MyDrive")
    if not drive_root.is_dir():
        raise RuntimeError("Drive unavailable. Check mount permissions")
    return drive_root / "WealthWallet/backups"


class Wallet:
    process = None
    archive = None

    def __init__(self, local, backups, backend="python", *, password=None, key=None):
        self.local = Path(local).resolve()
        self.local.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.backups = Path(backups).resolve()
        self.db = self.local / "wallet.sqlite3"
        self.env = tools()
        self.interval = int(os.getenv("COLAB_BACKUP_INTERVAL_SECONDS", "300"))
        self.keep = int(os.getenv("COLAB_BACKUP_KEEP", "10"))
        if self.interval < 1 or self.keep < 1:
            raise ValueError("Backup interval and retention must be positive")
        self.auto = enabled("COLAB_AUTO_BACKUP")
        self.env.update(APP_RUNTIME="colab", APP_MODE="server", BACKEND_TYPE=backend,
                        APP_ENV="production", AUTO_OPEN_BROWSER="false", SQLITE_ENCRYPTION="true",
                        FRONTEND_HOST="127.0.0.1", BACKEND_HOST="127.0.0.1",
                        WEALTH_WALLET_ENV_FILE=str(self.local / ".env"),
                        DATABASE_URL="sqlite:///" + self.db.as_posix(), MIGRATION_DATABASE_URL="",
                        BACKUP_DIR=str(self.local / "maintenance"))
        with socket.socket() as front, socket.socket() as back:
            for name, sock in (("FRONTEND_PORT", front), ("BACKEND_PORT", back)):
                sock.bind(("127.0.0.1", int(self.env.get(name) or 0)))
                self.env[name] = str(sock.getsockname()[1])
        self.port = int(self.env["FRONTEND_PORT"])
        self.url = f"http://127.0.0.1:{self.port}/api"
        self.env["API_BASE_URL"] = "http://127.0.0.1:" + self.env["BACKEND_PORT"] + "/api"
        key = key or getpass.getpass("SQLCipher key (keep separately / 原库密钥，新库请设置): ")
        password = password or getpass.getpass("Initial admin password / 新库管理员密码 (8–128): ")
        if not key.strip() or not password.strip() or not 8 <= len(password) <= 128:
            raise ValueError("Supply a nonempty key and an 8–128 character initial password")
        self.env.update(SQLITE_PASSWORD=key, ADMIN_PASSWORD=password)

    @property
    def running(self):
        return self.process is not None and self.process.poll() is None

    def run(self, command, mode="server"):
        env = dict(self.env, APP_MODE=mode)
        if mode == "standalone":
            env.update(STANDALONE_OUTPUT_DIR="dist/standalone", STANDALONE_STORAGE="file")
        if command in ("prepare", "build", "test"):
            env.pop("ADMIN_PASSWORD")
            env.pop("SQLITE_PASSWORD")
        if command == "test":
            with tempfile.TemporaryDirectory() as tmp:
                env.update(DATABASE_URL="sqlite:///" + Path(tmp, "test.db").as_posix(),
                           WEALTH_WALLET_ENV_FILE=str(Path(tmp, ".env")), BACKUP_DIR=tmp)
                self._run(command, env)
        else:
            self._run(command, env)

    def _run(self, command, env):
        args = [env["NODE"], "scripts/run.mjs", command]
        if command not in ("build", "test", "migrate", "prepare"):
            raise ValueError("Use wallet.start() for the supervised server")
        sp.run(args, cwd=ROOT, env=env, check=True)
        print(command, "OK")

    def initialize(self, source=None):
        from .backup import Archive
        if self.running:
            return
        if self.archive is None:
            self.archive = Archive(self)
        if not self.db.exists():
            self.archive.recover(source)
        self.run("migrate")
        self.archive.check(self.db)
        print("SQLite OK", self.env["BACKEND_TYPE"])

    def start(self):
        if self.running:
            return
        if not self.archive or not self.db.is_file():
            raise RuntimeError("Run initialize() first")
        for key in ("FRONTEND_PORT", "BACKEND_PORT"):
            with socket.socket() as probe:
                try:
                    probe.bind(("127.0.0.1", int(self.env[key])))
                except OSError as error:
                    raise RuntimeError(f"{key} occupied. Choose a free port") from error
        self.process = sp.Popen([self.env["NODE"], "scripts/run.mjs", "start"],
                                cwd=ROOT, env=self.env, stdin=sp.PIPE, stdout=sp.DEVNULL,
                                stderr=sp.DEVNULL)
        try:
            for _ in range(360):
                if not self.running:
                    break
                try:
                    with urllib.request.urlopen(self.url + "/health", timeout=1) as response:
                        if response.status == 200 and self.running:
                            print("Ready / 服务已启动", self.port)
                            if self.auto:
                                self.archive.schedule(self.interval)
                            return
                except OSError:
                    pass
                time.sleep(.25)
            raise RuntimeError("Startup failed. Check build, database key and free both ports")
        except BaseException:
            self.shutdown()
            raise

    def shutdown(self):
        if self.running:
            self.process.stdin.close()
            self.process.wait(timeout=60)

    def stop(self):
        if self.archive:
            self.archive.cancel()
        if self.running:
            self.shutdown()
            return self.archive.save()
