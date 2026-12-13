import argparse
import os
import getpass
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from .api.auth import create_user
from .config import DATABASE_URL
from .db import begin_write, build_engine
from .models import User
from .schemas import PASSWORD_MIN_LENGTH, AccountData, LedgerData, NewUser, RateData, SnapshotData
from .services.entries import add_account, add_ledger, save_rate, save_snapshot
from .services.reporting import months


def seed(db: Session, password: str, language: str):
    begin_write(db)
    if db.scalar(select(User.id).limit(1)):
        raise ValueError("Demo seed requires a new, migrated database")
    user = create_user(db, NewUser(username="demo", display_name="Alex", password=password,
                                 base_currency="CNY", language=language), admin=True)
    samples = [
        ("个人账本", "Personal", "#6453ed", "活期储蓄", "Savings", "银行存款", "Bank deposit", "CNY", 178450),
        ("个人账本", "Personal", "#6453ed", "指数基金", "Index funds", "基金", "Funds", "CNY", 123200),
        ("家庭账本", "Household", "#149384", "家庭储备金", "Household reserve", "银行存款", "Bank deposit", "CNY", 63650),
        ("家庭账本", "Household", "#149384", "信用卡", "Credit card", "信用卡", "Credit card", "CNY", -4590),
        ("海外账本", "International", "#bd7346", "美元储蓄", "USD savings", "银行存款", "Bank deposit", "USD", 19480),
    ]
    today = date.today()
    periods = list(months((today - timedelta(days=152)).replace(day=1), today))
    ledgers = {}
    for zh, en, color, name_zh, name_en, type_zh, type_en, currency, amount in samples:
        name = zh if language == "zh-CN" else en
        if name not in ledgers:
            ledgers[name] = add_ledger(db, user, LedgerData(name=name, color=color, base_currency="CNY"))
        account = add_account(db, user, ledgers[name].id, AccountData(
            name=name_zh if language == "zh-CN" else name_en,
            currency=currency,
            type=type_zh if language == "zh-CN" else type_en,
            opened_on=periods[0][0], is_investable=type_en == "Funds",
        ))
        for index, (_, day) in enumerate(periods):
            value = Decimal(amount) * Decimal([80, 84, 82, 91, 93, 98, 100][index]) / 100
            save_snapshot(db, user, SnapshotData(account_id=account.id, snapshot_date=day, balance=value, currency=currency))
    for _, day in periods:
        save_rate(db, RateData(base_currency="USD", quote_currency="CNY", rate_date=day,
                               rate=Decimal("7.19"), source="Demo sample"))
    db.commit()


def main():
    parser = argparse.ArgumentParser(description="Seed an empty Wealth Wallet database with sample balances")
    parser.add_argument("--language", choices=("en", "zh-CN"), default="zh-CN")
    args = parser.parse_args()
    with Session(build_engine(DATABASE_URL)) as db:
        try:
            seed(db, os.getenv("DEMO_PASSWORD") or getpass.getpass(f"Create a password for the demo user ({PASSWORD_MIN_LENGTH}+ characters): "),
                 args.language)
        except ValueError as error:
            parser.exit(1, f"{error}\n")
    print("Demo user: demo")


if __name__ == "__main__":
    main()
