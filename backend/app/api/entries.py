from datetime import date

from babel.numbers import get_currency_name
from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import select

from ..models import Account, ExchangeRate, FinancialRecord, Ledger, Membership, Snapshot, now
from ..schemas import CURRENCIES, Currency, Language, RateData, RateQuote, RecordData, SnapshotBatch
from ..security import Admin, DB, WRITERS, Viewer, account_access, ledger_access
from ..services.entries import latest_snapshot, money_values, record_fields, save_rate, save_snapshot, values
from ..services.rate_quotes import fetch_reference_rate

router = APIRouter(tags=["Snapshots, exchange rates and financial records"])


@router.get("/currencies")
def currencies(_user: Viewer) -> list[str]:
    return sorted(CURRENCIES)


@router.get("/currencies/names")
def currency_names() -> dict[str, dict[Language, str]]:
    # Setup and registration use the same static reference data before sign-in.
    names = {}
    for code in sorted(CURRENCIES):
        english = get_currency_name(code, locale="en")
        chinese = get_currency_name(code, locale="zh_CN")
        # ISO 4217 amendment 179 added XAD before Babel included its display names.
        if code == "XAD":
            english = "Arab Accounting Dinar" if english == code else english
            chinese = "阿拉伯记账第纳尔" if chinese == code else chinese
        names[code] = {"en": english, "zh-CN": chinese if chinese != code else english}
    return names


@router.get("/snapshots/draft")
def snapshot_draft(db: DB, user: Viewer, day: date):
    if day > date.today():
        raise HTTPException(422, "Snapshot date cannot be in the future")
    query = select(Account, Ledger.name, Ledger.base_currency).select_from(Account).join(Ledger, Ledger.id == Account.ledger_id).join(
        Membership, Membership.ledger_id == Ledger.id,
    ).where(
        Membership.user_id == user.id, Membership.role.in_(WRITERS),
        (Account.opened_on.is_(None) | (Account.opened_on <= day)),
        (Account.archived_at.is_(None) | (Account.archived_at > day)),
        (Ledger.archived_at.is_(None) | (Ledger.archived_at > day)),
    ).order_by(Membership.sort_order, Ledger.name, Account.sort_order, Account.id)
    result = []
    for account, ledger_name, ledger_base_currency in db.execute(query):
        previous = latest_snapshot(db, account.id, day, previous=True)
        current = latest_snapshot(db, account.id, day)
        result.append({**values(account), "ledger_name": ledger_name, "ledger_base_currency": ledger_base_currency,
                       "previous": money_values(previous) if previous else None,
                       "current": money_values(current) if current and current.snapshot_date == day else None})
    return result


@router.get("/snapshots")
def snapshots(db: DB, user: Viewer, account_id: int | None = None, ledger_id: int | None = None,
              start: date | None = None, end: date | None = None,
              offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=500)):
    query = select(Snapshot).join(Account).join(Membership, Membership.ledger_id == Account.ledger_id).where(
        Membership.user_id == user.id,
    )
    if account_id is not None:
        account_access(db, user, account_id)
        query = query.where(Snapshot.account_id == account_id)
    if ledger_id is not None:
        ledger_access(db, user, ledger_id)
        query = query.where(Account.ledger_id == ledger_id)
    if start:
        query = query.where(Snapshot.snapshot_date >= start)
    if end:
        query = query.where(Snapshot.snapshot_date <= end)
    return [money_values(row) for row in db.scalars(query.order_by(
        Snapshot.snapshot_date.desc(), Snapshot.id.desc(),
    ).offset(offset).limit(limit))]


@router.post("/snapshots/batch")
def batch(item: SnapshotBatch, db: DB, user: Viewer):
    keys = {(row.account_id, row.snapshot_date) for row in item.items}
    if len(keys) != len(item.items):
        raise HTTPException(422, "Duplicate account and date in the batch")
    result = [save_snapshot(db, user, row, confirm=item.confirm_changes) for row in item.items]
    db.commit()
    return [money_values(row) for row in result]


@router.get("/exchange-rates")
def exchange_rates(db: DB, user: Viewer, day: date | None = None, currency: Currency | None = None,
                   offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=500)):
    query = select(ExchangeRate)
    if day:
        query = query.where(ExchangeRate.rate_date == day)
    if currency:
        query = query.where((ExchangeRate.base_currency == currency) | (ExchangeRate.quote_currency == currency))
    superseded = set(db.scalars(select(ExchangeRate.supersedes_id).where(ExchangeRate.supersedes_id.is_not(None))))
    return [{**values(row), "is_current": row.id not in superseded} for row in db.scalars(
        query.order_by(ExchangeRate.rate_date.desc(), ExchangeRate.id.desc()).offset(offset).limit(limit),
    )]


@router.post("/exchange-rates", status_code=201)
def create_rate(item: RateData, db: DB, admin: Admin):
    row = save_rate(db, item)
    db.commit()
    return values(row)


@router.get("/exchange-rates/quote")
def reference_rate(db: DB, _admin: Admin, base_currency: Currency, quote_currency: Currency, day: date) -> RateQuote:
    if base_currency == quote_currency:
        raise HTTPException(422, "Choose two different currencies")
    if day > date.today():
        raise HTTPException(422, "Choose a reference rate date up to today")
    # Release the read transaction used for authentication before waiting on the provider.
    db.rollback()
    return fetch_reference_rate(base_currency, quote_currency, day)


@router.get("/financial-records")
def financial_records(db: DB, user: Viewer, ledger_id: int | None = None, start: date | None = None,
                      end: date | None = None, offset: int = Query(0, ge=0),
                      limit: int = Query(100, ge=1, le=500)):
    query = select(FinancialRecord).join(Membership, Membership.ledger_id == FinancialRecord.ledger_id).where(
        Membership.user_id == user.id, FinancialRecord.voided_at.is_(None),
    )
    if ledger_id is not None:
        ledger_access(db, user, ledger_id)
        query = query.where(FinancialRecord.ledger_id == ledger_id)
    if start:
        query = query.where(FinancialRecord.record_date >= start)
    if end:
        query = query.where(FinancialRecord.record_date <= end)
    return [money_values(row) for row in db.scalars(query.order_by(
        FinancialRecord.record_date.desc(), FinancialRecord.id.desc(),
    ).offset(offset).limit(limit))]


def matching_record(db: DB, fields: dict) -> FinancialRecord | None:
    return db.scalar(select(FinancialRecord).filter_by(**fields).where(FinancialRecord.voided_at.is_(None)).limit(1))


@router.post("/financial-records", status_code=201)
def add_record(item: RecordData, db: DB, user: Viewer):
    data = record_fields(db, user, item)
    row = matching_record(db, data) if item.granularity == "MONTHLY" else None
    if not row:
        row = FinancialRecord(**data, created_by=user.id)
        db.add(row)
    db.commit()
    return money_values(row)


def editable_record(db: DB, user: Viewer, record_id: int) -> FinancialRecord:
    row = db.scalar(select(FinancialRecord).join(
        Membership, Membership.ledger_id == FinancialRecord.ledger_id,
    ).where(FinancialRecord.id == record_id, Membership.user_id == user.id, FinancialRecord.voided_at.is_(None)))
    if not row:
        raise HTTPException(404, "Financial record not found")
    ledger_access(db, user, row.ledger_id, roles=WRITERS)
    return row


@router.put("/financial-records/{record_id}")
def edit_record(record_id: int, item: RecordData, db: DB, user: Viewer):
    row = editable_record(db, user, record_id)
    if row.ledger_id != item.ledger_id:
        raise HTTPException(422, "A record cannot change ledgers")
    data = record_fields(db, user, item, exclude_id=row.id)
    for key, value in data.items():
        setattr(row, key, value)
    db.commit()
    return money_values(row)


@router.delete("/financial-records/{record_id}", status_code=204)
def delete_record(record_id: int, db: DB, user: Viewer):
    editable_record(db, user, record_id).voided_at = now()
    db.commit()
