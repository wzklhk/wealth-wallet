from datetime import date, timedelta
from decimal import Decimal, localcontext
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query

from ..numeric import CALC, RATIO
from ..schemas import Currency
from ..security import DB, Viewer, account_access
from ..services.money import decimal_text
from ..services.reporting import (
    HistoryGranularity, Rates, asset_allocations, cash_flow_history, finance_totals, pick_ledgers, report_periods, valuation,
)

router = APIRouter(tags=["Dashboard and analytics"])


def historical_balances(report: dict, day: date) -> dict:
    positions = report["accounts"]
    return {
        **{key: report[key] for key in ("net_worth", "assets", "liabilities", "complete",
                                         "known_net_worth", "known_assets", "known_liabilities")},
        "account_count": len(positions),
        "valued_account_count": sum(row["converted"] is not None for row in positions),
        "estimated": any(any(step["rate_date"] > day for step in row["rate_path"]) and Decimal(row["original"])
                         for row in positions),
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
              ledger_type: str | None = None, account_type: str | None = None, account_id: int | None = None,
              include_allocation_history: bool = False, granularity: HistoryGranularity = "month"):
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
    report_rates = Rates(db, end, as_of=True)
    report = valuation(db, ledgers, end, code, rates=report_rates, **filters)
    baseline_day = since - timedelta(days=1) if start else end.replace(day=1) - timedelta(days=1)
    previous = valuation(db, ledgers, baseline_day, code, rates=Rates(db, baseline_day, as_of=True), **filters)
    ids = [ledger.id for ledger, _ in ledgers]
    finance_options = dict(account_id=account_id, account_type=account_type)
    periods = list(report_periods(since, end, granularity))
    history_rates = Rates.timeline(db, [period_end for _, period_end in periods[:-1]])
    cash_flows = cash_flow_history(db, ids, periods, code, **finance_options)
    history = []
    allocation_accounts = {}
    for (_, period_end), (income, expense) in zip(periods, cash_flows, strict=True):
        snapshot = report if period_end == end else valuation(
            db, ledgers, period_end, code, rates=next(history_rates), fallback_rates=report_rates, **filters,
        )
        point = {
            "date": period_end,
            **historical_balances(snapshot, period_end),
            "recorded_income": income,
            "recorded_expense": expense,
            "ledgers": [{"id": row["id"], "name": row["name"], **historical_balances(row, period_end)}
                        for row in snapshot["ledgers"]],
        }
        if include_allocation_history:
            point["allocations"] = asset_allocations(snapshot, include_shares=True)
            allocation_accounts.update((row["id"], row["name"]) for row in snapshot["accounts"])
        history.append(point)
    if include_allocation_history:
        report["allocation_accounts"] = [{"id": key, "name": name} for key, name in allocation_accounts.items()]
    current_finance = finance_totals(db, ids, end.replace(day=1), end, code, **finance_options)
    with localcontext(CALC):
        current, before = report["net_worth"], previous["net_worth"]
        change = Decimal(current) - Decimal(before) if current is not None and before is not None else None
        growth = (change / Decimal(before)).quantize(RATIO) if change is not None and Decimal(before) > 0 else None
    return {
        **report, **current_finance, "history": history, "allocations": asset_allocations(report),
        "history_granularity": granularity,
        "change_from": baseline_day, "net_worth_change": decimal_text(change) if change is not None else None,
        "growth_rate": decimal_text(growth) if growth is not None else None,
        "estimated_expense": None, "unexplained_difference": None,
    }
