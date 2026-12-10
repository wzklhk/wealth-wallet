from datetime import date, timedelta
from decimal import Decimal, localcontext
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query

from ..schemas import Currency, SnapshotBatch
from ..security import DB, Viewer, account_access
from ..services.entries import latest_snapshot, save_snapshot
from ..services.money import as_major, decimal_text
from ..services.reporting import asset_allocations, finance_totals, months, pick_ledgers, valuation

router = APIRouter(tags=["Dashboard and analytics"])


def historical_balances(report: dict) -> dict:
    positions = report["accounts"]
    return {
        **{key: report[key] for key in ("net_worth", "assets", "liabilities", "complete",
                                         "known_net_worth", "known_assets", "known_liabilities")},
        "account_count": len(positions),
        "valued_account_count": sum(row["converted"] is not None for row in positions),
    }


@router.get("/analytics/balance-sheet")
def balance_sheet(db: DB, user: Viewer, ledger_id: Annotated[list[int] | None, Query()] = None,
                  day: date | None = None, currency: Currency | None = None):
    end = day or date.today()
    if end > date.today():
        raise HTTPException(422, "Choose a valuation date up to today")
    ledgers = pick_ledgers(db, user, ledger_id)
    code = currency or (ledgers[0][0].base_currency if ledger_id and len(ledgers) == 1 else user.base_currency)
    return valuation(db, ledgers, end, code)


@router.get("/dashboard")
@router.get("/analytics")
def dashboard(db: DB, user: Viewer, ledger_id: Annotated[list[int] | None, Query()] = None,
              day: date | None = None, start: date | None = None, currency: Currency | None = None,
              ledger_type: str | None = None, account_type: str | None = None, account_id: int | None = None):
    end = day or date.today()
    default_start = end.replace(day=1)
    for _ in range(5):
        if default_start <= date(1, 1, 1):
            break
        default_start = (default_start - timedelta(days=1)).replace(day=1)
    since = start or default_start
    if end > date.today() or since > end or (end - since).days > 1840 or since == date.min:
        raise HTTPException(422, "Choose a valid historical range of up to five years")
    if account_id is not None:
        account = account_access(db, user, account_id)
        ledger_id = ledger_id or [account.ledger_id]
    ledgers = pick_ledgers(db, user, ledger_id, ledger_type)
    code = currency or (ledgers[0][0].base_currency if ledger_id and len(ledgers) == 1 else user.base_currency)
    filters = dict(account_type=account_type, account_id=account_id)
    report = valuation(db, ledgers, end, code, **filters)
    baseline_day = since - timedelta(days=1) if start else end.replace(day=1) - timedelta(days=1)
    previous = valuation(db, ledgers, baseline_day, code, **filters)
    ids = [ledger.id for ledger, _ in ledgers]
    finance_options = dict(account_id=account_id, account_type=account_type)
    history = []
    for period_start, period_end in months(since, end):
        snapshot = report if period_end == end else valuation(db, ledgers, period_end, code, **filters)
        finance = finance_totals(db, ids, period_start, period_end, code, **finance_options)
        history.append({
            "date": period_end,
            **historical_balances(snapshot),
            "recorded_income": finance["recorded_income"],
            "recorded_expense": finance["recorded_expense"],
            "ledgers": [{"id": row["id"], "name": row["name"], **historical_balances(row)}
                        for row in snapshot["ledgers"]],
        })
    current_finance = finance_totals(db, ids, end.replace(day=1), end, code, **finance_options)
    with localcontext() as arithmetic:
        arithmetic.prec = 384
        current, before = report["net_worth"], previous["net_worth"]
        change = Decimal(current) - Decimal(before) if current is not None and before is not None else None
        growth = (change / Decimal(before)).quantize(Decimal("0.0001")) if change is not None and Decimal(before) > 0 else None
    return {
        **report, **current_finance, "history": history, "allocations": asset_allocations(report),
        "change_from": baseline_day, "net_worth_change": decimal_text(change) if change is not None else None,
        "growth_rate": decimal_text(growth) if growth is not None else None,
        "estimated_expense": None, "unexplained_difference": None,
    }


@router.post("/snapshots/preview")
def preview(item: SnapshotBatch, db: DB, user: Viewer):
    days = {row.snapshot_date for row in item.items}
    if len(days) != 1 or len({row.account_id for row in item.items}) != len(item.items):
        raise HTTPException(422, "Preview requires one date and unique accounts")
    accounts = [account_access(db, user, row.account_id) for row in item.items]
    ledgers = pick_ledgers(db, user, list({row.ledger_id for row in accounts}))
    day = next(iter(days))
    with db.begin_nested() as savepoint:
        changes = []
        for row in item.items:
            save_snapshot(db, user, row, confirm=True)
            prior = latest_snapshot(db, row.account_id, day, previous=True)
            change = None
            if prior and prior.currency == row.currency:
                change = decimal_text(row.balance - as_major(prior.balance, prior.currency))
            changes.append({"id": row.account_id, "change": change})
        summaries = []
        for ledger, member in ledgers:
            result = valuation(db, [(ledger, member)], day, ledger.base_currency)
            summaries.append({**result["ledgers"][0], "currency": ledger.base_currency})
        savepoint.rollback()
        return {"ledgers": summaries, "changes": changes}
