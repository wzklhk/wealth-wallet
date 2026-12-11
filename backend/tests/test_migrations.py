from datetime import date, timedelta

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import inspect
from sqlalchemy.orm import Session

from app.db import build_engine
from app.models import FinancialRecord, Ledger, Membership, Snapshot, User
from conftest import BACKEND


@pytest.mark.parametrize("sqlite_encryption", [True, False], indirect=True)
@pytest.mark.parametrize(("old_admin_name", "new_admin_name"), [("Admin", "Administrator"), ("Wallet Admin", "Wallet Admin")])
def test_migration_preserves_snapshots_and_account_references(
    tmp_path, monkeypatch, sqlite_encryption, old_admin_name, new_admin_name,
):
    url = f"sqlite:///{(tmp_path / 'legacy.sqlite3').as_posix()}"
    monkeypatch.setattr("app.config.DATABASE_URL", url)
    config = Config(str(BACKEND / "alembic.ini"))
    command.upgrade(config, "0002")

    engine = build_engine(url)
    day = date(2025, 1, 31)
    try:
        with Session(engine) as db:
            ledger = Ledger(name="Legacy", type="", description="", base_currency="EUR", icon="", color="")
            user = User(username="owner", password_hash="legacy", display_name="Owner", base_currency="CNY", language="en")
            admin = User(username="admin", password_hash="original", display_name=old_admin_name,
                         base_currency="JPY", language="en")
            db.add_all([ledger, user, admin])
            db.flush()
            db.add(Membership(ledger_id=ledger.id, user_id=user.id, role="OWNER"))
            sql = (
                "INSERT INTO accounts (ledger_id, name, type, balance_type, currency, institution, description, icon, "
                "color, sort_order, is_investable, is_archived, created_at, updated_at) "
                "VALUES (?, ?, '', ?, 'JPY', '', '', '', '', 0, 0, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
            )
            account = db.connection().exec_driver_sql(sql, (ledger.id, "Savings", "ASSET")).lastrowid
            debt = db.connection().exec_driver_sql(sql, (ledger.id, "Credit card", "LIABILITY")).lastrowid
            empty = db.connection().exec_driver_sql(sql, (ledger.id, "Empty", "ASSET")).lastrowid
            db.add_all([
                Snapshot(account_id=account, snapshot_date=day, balance=1234, currency="JPY",
                         notes="", created_by=user.id),
                Snapshot(account_id=debt, snapshot_date=day, balance=1050, currency="USD",
                         notes="statement", created_by=user.id),
                Snapshot(account_id=debt, snapshot_date=day + timedelta(days=1), balance=0, currency="JPY",
                         notes="paid", created_by=user.id),
            ])
            db.add(FinancialRecord(ledger_id=ledger.id, account_id=debt, record_date=day, record_type="EXPENSE",
                                   category="", amount=100, currency="JPY", granularity="TRANSACTION",
                                   description="", created_by=user.id))
            db.commit()

        command.upgrade(config, "head")
        with engine.connect() as connection:
            columns = {column["name"]: column for column in inspect(connection).get_columns("accounts")}
            assert not columns["currency"]["nullable"]
            assert "balance_type" not in columns
            assert connection.exec_driver_sql("SELECT id, currency FROM accounts ORDER BY id").all() == [
                (account, "JPY"), (debt, "JPY"), (empty, "EUR"),
            ]
            assert connection.exec_driver_sql("PRAGMA foreign_keys").scalar() == 1
            assert connection.exec_driver_sql("PRAGMA foreign_key_check").all() == []
            assert connection.exec_driver_sql(
                "SELECT users.username, ledgers.name, user_ledgers.role FROM user_ledgers "
                "JOIN users ON users.id = user_ledgers.user_id JOIN ledgers ON ledgers.id = user_ledgers.ledger_id"
            ).one() == ("owner", "Legacy", "OWNER")
            assert connection.exec_driver_sql(
                "SELECT username, display_name, is_admin, password_hash FROM users ORDER BY username"
            ).all() == [("admin", new_admin_name, 1, "original"), ("owner", "Owner", 0, "legacy")]
            assert connection.exec_driver_sql(
                "SELECT account_id, balance, currency, notes FROM account_snapshots ORDER BY id"
            ).all() == [(account, 1234, "JPY", ""), (debt, -1050, "USD", "statement"), (debt, 0, "JPY", "paid")]
            assert connection.exec_driver_sql("SELECT account_id, amount, currency FROM financial_records").one() == (
                debt, 100, "JPY",
            )
    finally:
        engine.dispose()
