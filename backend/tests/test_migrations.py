from datetime import date

from alembic import command
from alembic.config import Config
from sqlalchemy import inspect
from sqlalchemy.orm import Session

from app.db import build_engine
from app.models import FinancialRecord, Ledger, Snapshot, User
from conftest import BACKEND


def test_migration_preserves_snapshots_and_account_references(tmp_path, monkeypatch):
    url = f"sqlite:///{(tmp_path / 'legacy.sqlite3').as_posix()}"
    monkeypatch.setattr("app.config.DATABASE_URL", url)
    config = Config(str(BACKEND / "alembic.ini"))
    command.upgrade(config, "0002")

    engine = build_engine(url)
    day = date(2025, 1, 31)
    try:
        with Session(engine) as db:
            ledger = Ledger(name="Legacy", type="", description="", base_currency="CNY", icon="", color="")
            user = User(username="owner", password_hash="legacy", display_name="Owner", base_currency="CNY", language="en")
            db.add_all([ledger, user])
            db.flush()
            account = db.connection().exec_driver_sql(
                "INSERT INTO accounts (ledger_id, name, type, balance_type, currency, institution, description, icon, "
                "color, sort_order, is_investable, is_archived, created_at, updated_at) "
                "VALUES (?, 'Savings', '', 'ASSET', 'JPY', '', '', '', '', 0, 0, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
                (ledger.id,),
            ).lastrowid
            db.add(Snapshot(account_id=account, snapshot_date=day, balance=1234, currency="JPY", notes="", created_by=user.id))
            db.add(FinancialRecord(ledger_id=ledger.id, account_id=account, record_date=day, record_type="EXPENSE",
                                   category="", amount=100, currency="JPY", granularity="TRANSACTION",
                                   description="", created_by=user.id))
            db.commit()

        command.upgrade(config, "head")
        with engine.connect() as connection:
            assert "currency" not in {column["name"] for column in inspect(connection).get_columns("accounts")}
            assert connection.exec_driver_sql("PRAGMA foreign_keys").scalar() == 1
            assert connection.exec_driver_sql("PRAGMA foreign_key_check").all() == []
            assert connection.exec_driver_sql("SELECT account_id, balance, currency FROM account_snapshots").one() == (
                account, 1234, "JPY",
            )
            assert connection.exec_driver_sql("SELECT account_id, amount, currency FROM financial_records").one() == (
                account, 100, "JPY",
            )
    finally:
        engine.dispose()
