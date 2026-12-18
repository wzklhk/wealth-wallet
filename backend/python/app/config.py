import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[3]
ENV_FILE = Path(os.getenv("WEALTH_WALLET_ENV_FILE", str(ROOT / ".env"))).resolve()
for name in ("SQLITE_PASSWORD", "ADMIN_PASSWORD"):
    if not os.getenv(name, "").strip():
        os.environ.pop(name, None)
load_dotenv(ENV_FILE, interpolate=False)


def local_path(value: str) -> Path:
    return (Path(os.getenv("WEALTH_WALLET_STATE_ROOT", ROOT)) / value).resolve()


def env_flag(name: str, default: str) -> bool:
    value = os.getenv(name, default).strip().lower()
    if value not in ("true", "false"):
        raise ValueError(f"{name} must be true or false")
    return value == "true"


DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./data/wealth_wallet.db")
if DATABASE_URL.startswith("sqlite:///") and not DATABASE_URL.endswith(":memory:"):
    DATABASE_URL = "sqlite:///" + local_path(DATABASE_URL.removeprefix("sqlite:///")).as_posix()
SQLITE_ENCRYPTION = env_flag("SQLITE_ENCRYPTION", "true")
BACKUP_DIR = local_path(os.getenv("BACKUP_DIR", "backups"))
SERVER_MODE = os.getenv("APP_ENV", "local") == "server"
APP_NAME = os.getenv("APP_NAME", "Wealth Wallet")
DEFAULT_CURRENCY = os.getenv("DEFAULT_CURRENCY", "CNY").upper()
DEFAULT_LANGUAGE = os.getenv("DEFAULT_LANGUAGE", "zh-CN")
