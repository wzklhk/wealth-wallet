from datetime import date, datetime, timezone

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, Index, String, Text, UniqueConstraint
from sqlalchemy.dialects.mysql import DATETIME
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

MYSQL_TABLE_OPTIONS = {
    "mysql_engine": "InnoDB",
    "mysql_charset": "utf8mb4",
    "mysql_collate": "utf8mb4_0900_bin",
}


def mysql_varchar(length: int) -> String:
    return String().with_variant(String(length), "mysql")


def now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class Base(DeclarativeBase):
    type_annotation_map = {
        str: String().with_variant(Text(), "mysql"),
        datetime: DateTime().with_variant(DATETIME(fsp=6), "mysql"),
    }
    __table_args__ = MYSQL_TABLE_OPTIONS


class Timestamped:
    created_at: Mapped[datetime] = mapped_column(default=now)
    updated_at: Mapped[datetime] = mapped_column(default=now, onupdate=now)


class User(Timestamped, Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(mysql_varchar(64), unique=True)
    password_hash: Mapped[str]
    display_name: Mapped[str]
    base_currency: Mapped[str]
    language: Mapped[str]
    is_active: Mapped[bool] = mapped_column(default=True)
    is_admin: Mapped[bool] = mapped_column(default=False)


class Ledger(Timestamped, Base):
    __tablename__ = "ledgers"
    __table_args__ = MYSQL_TABLE_OPTIONS | {"sqlite_autoincrement": True}
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str]
    type: Mapped[str]
    description: Mapped[str]
    base_currency: Mapped[str]
    icon: Mapped[str]
    color: Mapped[str]
    is_archived: Mapped[bool] = mapped_column(default=False)
    archived_at: Mapped[date | None]


class Membership(Base):
    __tablename__ = "user_ledgers"
    __table_args__ = (CheckConstraint("role IN ('OWNER', 'EDITOR', 'VIEWER')"), MYSQL_TABLE_OPTIONS)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    ledger_id: Mapped[int] = mapped_column(ForeignKey("ledgers.id"), primary_key=True, index=True)
    role: Mapped[str]
    include_in_total: Mapped[bool] = mapped_column(default=True)
    is_hidden: Mapped[bool] = mapped_column(default=False)
    sort_order: Mapped[int] = mapped_column(default=0)
    created_at: Mapped[datetime] = mapped_column(default=now)


class Account(Timestamped, Base):
    __tablename__ = "accounts"
    __table_args__ = MYSQL_TABLE_OPTIONS | {"sqlite_autoincrement": True}
    id: Mapped[int] = mapped_column(primary_key=True)
    ledger_id: Mapped[int] = mapped_column(ForeignKey("ledgers.id"), index=True)
    name: Mapped[str]
    currency: Mapped[str] = mapped_column(mysql_varchar(3))
    type: Mapped[str]
    institution: Mapped[str]
    description: Mapped[str]
    icon: Mapped[str]
    color: Mapped[str]
    sort_order: Mapped[int] = mapped_column(default=0)
    is_investable: Mapped[bool] = mapped_column(default=False)
    is_archived: Mapped[bool] = mapped_column(default=False)
    opened_on: Mapped[date | None]
    archived_at: Mapped[date | None]


class Snapshot(Timestamped, Base):
    __tablename__ = "account_snapshots"
    __table_args__ = (UniqueConstraint("account_id", "snapshot_date"),
                      MYSQL_TABLE_OPTIONS | {"sqlite_autoincrement": True})
    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"))
    snapshot_date: Mapped[date]
    balance: Mapped[int] = mapped_column(BigInteger)
    currency: Mapped[str]
    notes: Mapped[str]
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))


class ExchangeRate(Base):
    __tablename__ = "exchange_rates"
    __table_args__ = (
        Index("ix_exchange_pair_date", "base_currency", "quote_currency", "rate_date"),
        CheckConstraint("base_currency <> quote_currency"),
        MYSQL_TABLE_OPTIONS,
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    base_currency: Mapped[str] = mapped_column(mysql_varchar(3))
    quote_currency: Mapped[str] = mapped_column(mysql_varchar(3))
    rate: Mapped[str]
    rate_date: Mapped[date]
    source: Mapped[str]
    supersedes_id: Mapped[int | None] = mapped_column(ForeignKey("exchange_rates.id"), unique=True)
    created_at: Mapped[datetime] = mapped_column(default=now)


class FinancialRecord(Timestamped, Base):
    __tablename__ = "financial_records"
    __table_args__ = (
        Index("ix_finance_ledger_date", "ledger_id", "record_date"),
        CheckConstraint("granularity IN ('TRANSACTION', 'MONTHLY')"),
        CheckConstraint("record_type IN ('INCOME', 'EXPENSE', 'INVESTMENT_GAIN', 'INVESTMENT_LOSS',"
                        " 'TRANSFER_IN', 'TRANSFER_OUT', 'ADJUSTMENT')"),
        MYSQL_TABLE_OPTIONS,
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    ledger_id: Mapped[int] = mapped_column(ForeignKey("ledgers.id"))
    account_id: Mapped[int | None] = mapped_column(ForeignKey("accounts.id"))
    record_date: Mapped[date]
    record_type: Mapped[str]
    category: Mapped[str]
    amount: Mapped[int] = mapped_column(BigInteger)
    currency: Mapped[str]
    granularity: Mapped[str]
    period_start: Mapped[date | None]
    period_end: Mapped[date | None]
    description: Mapped[str]
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    voided_at: Mapped[datetime | None]


class LoginLimit(Base):
    __tablename__ = "login_limits"
    key: Mapped[str] = mapped_column(mysql_varchar(255), primary_key=True)
    attempts: Mapped[int]
    reset_at: Mapped[datetime] = mapped_column(index=True)


class LoginSession(Base):
    __tablename__ = "sessions"
    token_hash: Mapped[str] = mapped_column(mysql_varchar(64), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    expires_at: Mapped[datetime] = mapped_column(index=True)
