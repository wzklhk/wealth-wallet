from datetime import date, timedelta

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import MetaData, Table, inspect
from sqlalchemy.orm import Session

from app.db import build_engine, database_target
from app.models import FinancialRecord, Ledger, Membership, Snapshot, User, now
from conftest import BACKEND


@pytest.mark.parametrize("sqlite_encryption", [True, False], indirect=True)
@pytest.mark.parametrize(("old_admin_name", "new_admin_name"), [("Admin", "Administrator"), ("Wallet Admin", "Wallet Admin")])
def test_migration_preserves_snapshots_and_account_references(
    database_url, monkeypatch, sqlite_encryption, old_admin_name, new_admin_name,
):
    monkeypatch.setattr("app.config.DATABASE_URL", database_url)
    config = Config(str(BACKEND / "alembic.ini"))
    command.upgrade(config, "0002")

    engine = build_engine(database_url)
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
            accounts = Table("accounts", MetaData(), autoload_with=db.connection())
            insert = accounts.insert().values(
                ledger_id=ledger.id, type="", currency="JPY", institution="", description="", icon="", color="",
                sort_order=0, is_investable=False, is_archived=False, created_at=now(), updated_at=now(),
            )
            account = db.execute(insert.values(name="Savings", balance_type="ASSET")).inserted_primary_key[0]
            debt = db.execute(insert.values(name="Credit card", balance_type="LIABILITY")).inserted_primary_key[0]
            empty = db.execute(insert.values(name="Empty", balance_type="ASSET")).inserted_primary_key[0]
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
            if engine.dialect.name == "sqlite":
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


@pytest.mark.parametrize(("scheme", "driver"), [("mysql", "pymysql"), ("postgresql", "psycopg")])
def test_database_url_preserves_escaped_credentials(scheme, driver):
    target = database_target(f"{scheme}://wallet:p%40ss%25word@localhost/wallet?connect_timeout=5")
    assert target.drivername == f"{scheme}+{driver}"
    assert target.password == "p@ss%word"
    assert target.query["connect_timeout"] == "5"
