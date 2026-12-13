from calendar import monthrange
from datetime import date
from decimal import localcontext

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Account, ExchangeRate, FinancialRecord, Ledger, Membership, Snapshot, User
from ..schemas import AccountData, LedgerData, RateData, RecordData, SnapshotData
from ..security import WRITERS, account_access, ledger_access
from .money import as_major, as_minor, decimal_text


def values(row) -> dict:
    return {col.key: getattr(row, col.key) for col in row.__table__.columns}


def money_values(row: Snapshot | FinancialRecord) -> dict:
    data = values(row)
    field = "balance" if isinstance(row, Snapshot) else "amount"
    data[field] = decimal_text(as_major(data[field], row.currency))
    return data


def add_ledger(db: Session, user: User, data: LedgerData) -> Ledger:
    row = Ledger(**data.model_dump())
    db.add(row)
    db.flush()
    db.add(Membership(ledger_id=row.id, user_id=user.id, role="OWNER"))
    db.flush()
    return row


def add_account(db: Session, user: User, ledger_id: int, data: AccountData) -> Account:
    ledger, _ = ledger_access(db, user, ledger_id, roles=WRITERS)
    if ledger.is_archived:
        raise HTTPException(409, "Archived ledger")
    if data.opened_on and data.opened_on > date.today():
        raise HTTPException(422, "Account opening date cannot be in the future")
    fields = {**data.model_dump(), "currency": data.currency or ledger.base_currency}
    row = Account(ledger_id=ledger_id, **fields)
    db.add(row)
    db.flush()
    return row


def latest_snapshot(db: Session, account_id: int, day: date, *, previous=False) -> Snapshot | None:
    before = Snapshot.snapshot_date < day if previous else Snapshot.snapshot_date <= day
    return db.scalar(select(Snapshot).where(Snapshot.account_id == account_id, before)
                     .order_by(Snapshot.snapshot_date.desc()).limit(1))


def snapshot_account_access(db: Session, user: User, account_id: int, *, roles=()) -> Account:
    if not user.is_admin:
        return account_access(db, user, account_id, roles=roles)
    account = db.get(Account, account_id)
    if account is None:
        raise HTTPException(404, "Account not found")
    return account


def snapshot_fields(db: Session, user: User, item: SnapshotData, *, existing: Snapshot | None = None) -> dict:
    account = snapshot_account_access(db, user, item.account_id, roles=WRITERS)
    fields = {**item.model_dump(), "balance": as_minor(item.balance, item.currency)}
    # Archiving can leave a snapshot on the archive date. Its balance and notes can still be corrected.
    if existing and (existing.account_id, existing.snapshot_date) == (account.id, item.snapshot_date):
        return fields
    ledger = db.get(Ledger, account.ledger_id)
    day = item.snapshot_date
    if day > date.today() or (account.opened_on and day < account.opened_on):
        raise HTTPException(422, "Snapshot date is outside the account's lifetime")
    if (account.archived_at and day >= account.archived_at) or (ledger.archived_at and day >= ledger.archived_at):
        raise HTTPException(409, "Snapshot date falls on or after the archive date")
    return fields


def save_snapshot(db: Session, user: User, item: SnapshotData, *, confirm=False) -> Snapshot:
    fields = snapshot_fields(db, user, item)
    row = db.scalar(select(Snapshot).filter_by(account_id=item.account_id, snapshot_date=item.snapshot_date))
    if row:
        if all(getattr(row, key) == value for key, value in fields.items()):
            return row
        if not confirm:
            raise HTTPException(409, "Confirm changes to existing snapshots. Historical reports will recalculate.")
        for key, value in fields.items():
            setattr(row, key, value)
    else:
        row = Snapshot(**fields, created_by=user.id)
        db.add(row)
    db.flush()
    return row


def current_rates():
    return select(ExchangeRate).where(~ExchangeRate.id.in_(
        select(ExchangeRate.supersedes_id).where(ExchangeRate.supersedes_id.is_not(None)),
    ))


def save_rate(db: Session, item: RateData) -> ExchangeRate:
    if item.base_currency == item.quote_currency:
        raise HTTPException(422, "Choose two different currencies")
    # A pair has one effective quote per day, independent of which direction was entered.
    existing = db.scalar(current_rates().where(
        ExchangeRate.rate_date == item.rate_date,
        ExchangeRate.base_currency.in_((item.base_currency, item.quote_currency)),
        ExchangeRate.quote_currency.in_((item.base_currency, item.quote_currency)),
    ))
    with localcontext() as arithmetic:
        arithmetic.prec = 64
        normalized = decimal_text(item.rate.normalize())
    if existing:
        if item.correct_id is None:
            if (existing.base_currency == item.base_currency and existing.quote_currency == item.quote_currency
                    and existing.rate == normalized and existing.source == item.source):
                return existing
            raise HTTPException(409, "A quote already exists for this currency pair and date")
        if item.correct_id != existing.id or not item.confirm_history_change:
            raise HTTPException(409, "Confirm a correction to the current quote. Historical reports may change.")
    elif item.correct_id:
        raise HTTPException(409, "The quote to correct is unavailable")
    row = ExchangeRate(base_currency=item.base_currency, quote_currency=item.quote_currency,
                       rate=normalized, rate_date=item.rate_date, source=item.source,
                       supersedes_id=existing.id if existing else None)
    db.add(row)
    db.flush()
    return row


def record_fields(db: Session, user: User, item: RecordData, *, exclude_id: int | None = None) -> dict:
    ledger, _ = ledger_access(db, user, item.ledger_id, roles=WRITERS)
    if ledger.archived_at and item.record_date >= ledger.archived_at:
        raise HTTPException(409, "Record date falls on or after the archive date")
    if item.account_id:
        account = account_access(db, user, item.account_id, roles=WRITERS)
        if account.ledger_id != ledger.id:
            raise HTTPException(422, "Record account must belong to the ledger")
    if item.amount < 0 and item.record_type != "ADJUSTMENT":
        raise HTTPException(422, "Enter a nonnegative amount for this record type")
    data = item.model_dump()
    data.update(amount=as_minor(item.amount, item.currency), period_start=None, period_end=None)
    if item.granularity == "MONTHLY":
        period = item.record_date.replace(day=1)
        end = period.replace(day=monthrange(period.year, period.month)[1])
        if item.account_id is not None:
            raise HTTPException(422, "Monthly summaries are entered for the entire ledger")
        if ledger.archived_at and end >= ledger.archived_at:
            raise HTTPException(409, "Monthly period overlaps the ledger archive date")
        data.update(period_start=period, period_end=end, record_date=end)
        query = select(FinancialRecord).where(
            FinancialRecord.ledger_id == ledger.id, FinancialRecord.period_start == period, FinancialRecord.voided_at.is_(None),
            FinancialRecord.granularity == "MONTHLY", FinancialRecord.record_type == item.record_type,
            FinancialRecord.currency == item.currency,
            (FinancialRecord.category == item.category) | (FinancialRecord.category == "") |
            (item.category == ""),
        )
        if exclude_id is not None:
            query = query.where(FinancialRecord.id != exclude_id)
        previous = db.scalar(query.limit(1))
        if previous:
            if exclude_id is None and all(getattr(previous, key) == value for key, value in data.items()):
                return data
            raise HTTPException(409, "Edit the existing monthly summary or use a distinct category")
    return data
