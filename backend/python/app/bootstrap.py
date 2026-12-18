import os
import secrets
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from shutil import copyfile
from tempfile import NamedTemporaryFile

from dotenv import dotenv_values, set_key
from sqlalchemy import make_url

from . import config


class CredentialSetupError(RuntimeError):
    pass


def configured_password(name: str) -> str:
    value = os.getenv(name, "")
    if not value.strip():
        value = dotenv_values(config.ENV_FILE, interpolate=False).get(name) or ""
    return value if value.strip() else ""


@contextmanager
def lock_env_file(path: Path) -> Iterator[None]:
    lock_path = path.with_name(path.name + ".lock")
    fd = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
    with os.fdopen(fd, "r+b") as lock:
        if os.name == "nt":
            from msvcrt import LK_LOCK, locking

            locking(lock.fileno(), LK_LOCK, 1)
        else:
            from fcntl import LOCK_EX, flock

            flock(lock, LOCK_EX)
        yield


def initial_password(name: str, *, check_new: Callable[[], None] | None = None) -> str:
    if password := configured_password(name):
        return password
    if os.getenv("WEALTH_WALLET_ENV_READONLY") == "1":
        raise CredentialSetupError(f"Set {name} before starting. Temporary overrides do not write to .env.")
    path = config.ENV_FILE
    try:
        with lock_env_file(path):
            if password := configured_password(name):
                return password
            if check_new is not None:
                check_new()
            password = secrets.token_urlsafe(32)
            with NamedTemporaryFile(dir=path.parent, prefix=path.name + ".", delete=False) as staged:
                candidate = Path(staged.name)
            try:
                if path.exists():
                    copyfile(path, candidate)
                set_key(candidate, name, password)
                candidate.replace(path)
            finally:
                candidate.unlink(missing_ok=True)
    except OSError as error:
        raise CredentialSetupError(f"Could not save {name} to {path}. Set it before starting.") from error
    print(f"Generated {name} in {path}", flush=True)
    return password


def prepare_sqlite_password(url: str) -> None:
    target = make_url(url)
    if (not config.SQLITE_ENCRYPTION or target.get_backend_name() != "sqlite"
            or target.database in (None, "", ":memory:")):
        return
    path = Path(target.database)

    def check_new():
        if path.is_file():
            with path.open("rb") as database:
                if database.read(16) == b"SQLite format 3\x00":
                    raise CredentialSetupError(
                        "An existing plaintext SQLite database needs app.maintenance encrypt, "
                        "or SQLITE_ENCRYPTION=false to keep using plaintext."
                    )
        if path.exists() or any(Path(str(path) + suffix).exists() for suffix in ("-wal", "-journal")):
            raise CredentialSetupError("An existing SQLite database needs its original SQLITE_PASSWORD in .env.")

    os.environ["SQLITE_PASSWORD"] = initial_password("SQLITE_PASSWORD", check_new=check_new)
