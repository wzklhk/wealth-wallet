from bisect import bisect_left
from calendar import monthrange
from collections import defaultdict, deque
from datetime import date, datetime, time, timedelta
from decimal import Decimal, localcontext
from typing import Literal

from fastapi import HTTPException
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from ..models import Account, ExchangeRate, FinancialRecord, Ledger, Membership, Snapshot, User
from ..security import ledger_access
from .entries import current_rates
from .money import as_major, decimal_text, quantize


HistoryGranularity = Literal["day", "week", "month", "quarter", "year"]


class Rates:
    def __init__(self, db: Session, day: date, *, as_of: bool = False):
        self.edges: dict = defaultdict(dict)
        query = current_rates()
        if as_of or day >= date.today():
            query = query.where(query.selected_columns.rate_date <= day)
        else:
            query = query.where(query.selected_columns.rate_date == day)
        for row in db.scalars(query.order_by(query.selected_columns.rate_date.desc(), query.selected_columns.id.desc())):
            if row.quote_currency in self.edges[row.base_currency]:
                continue
            self._apply(row)

    def _apply(self, row: ExchangeRate) -> None:
        rate = Decimal(row.rate)
        details = dict(id=row.id, rate_date=row.rate_date, source=row.source,
                       base_currency=row.base_currency, quote_currency=row.quote_currency, rate=row.rate)
        with localcontext() as arithmetic:
            arithmetic.prec = 64
            self.edges[row.base_currency][row.quote_currency] = (rate, {**details, "inverse": False})
            self.edges[row.quote_currency][row.base_currency] = (Decimal(1) / rate, {**details, "inverse": True})

    @classmethod
    def timeline(cls, db: Session, days: list[date]):
        if not days:
            return
        rates = cls(db, days[0], as_of=True)
        query = current_rates().where(ExchangeRate.rate_date > days[0], ExchangeRate.rate_date <= days[-1])
        later = iter(db.scalars(query.order_by(ExchangeRate.rate_date, ExchangeRate.id)).all())
        quote = next(later, None)
        for day in days:
            while quote is not None and quote.rate_date <= day:
                rates._apply(quote)
                quote = next(later, None)
            yield rates

    def factor(self, source: str, target: str):
        queue = deque([(source, Decimal(1), [])])
        visited = {source}
        with localcontext() as arithmetic:
            arithmetic.prec = 64
            while queue:
                code, total, path = queue.popleft()
                if code == target:
                    return total, path
                # Prefer the fewest conversions, newest quotes first, then code for stable ties.
                neighbors = sorted(self.edges.get(code, {}).items())
                neighbors.sort(key=lambda entry: entry[1][1]["rate_date"], reverse=True)
                for other, (factor, detail) in neighbors:
                    if other not in visited:
                        visited.add(other)
                        queue.append((other, total * factor, [*path, detail]))
        return None, []


def converted(amount: Decimal, factor: Decimal, code: str) -> Decimal:
    with localcontext() as arithmetic:
        arithmetic.prec = max(64, abs(factor.adjusted()) + 32)
        return quantize(amount * factor, code)


def pick_ledgers(db: Session, user: User, ids: list[int] | None, ledger_type: str | None = None):
    query = select(Ledger, Membership).join(Membership).where(Membership.user_id == user.id)
    if ids:
        for item in set(ids):
            ledger_access(db, user, item)
        query = query.where(Ledger.id.in_(set(ids)))
    else:
        query = query.where(Membership.include_in_total.is_(True))
    if ledger_type:
        query = query.where(Ledger.type == ledger_type)
    return list(db.execute(query.order_by(Membership.sort_order, Ledger.name, Ledger.id)))


def totals(rows: list[dict], code: str) -> dict:
    def show(amount: Decimal):
        return decimal_text(quantize(amount, code))

    with localcontext() as arithmetic:
        arithmetic.prec = 384
        assets = liabilities = investable = Decimal(0)
        assets_ok = liabilities_ok = investable_ok = True
        for row in rows:
            original = Decimal(row["original"])
            amount = row["converted"]
            if original > 0:
                if amount is None:
                    assets_ok = False
                    if row["is_investable"]:
                        investable_ok = False
                else:
                    assets += Decimal(amount)
                    if row["is_investable"]:
                        investable += Decimal(amount)
            elif original < 0:
                if amount is None:
                    liabilities_ok = False
                else:
                    liabilities -= Decimal(amount)

        valid = assets_ok and liabilities_ok
        known_net_worth = show(assets - liabilities)
        return {
            "assets": show(assets) if assets_ok else None,
            "liabilities": show(liabilities) if liabilities_ok else None,
            "net_worth": known_net_worth if valid else None,
            "known_assets": show(assets),
            "known_liabilities": show(liabilities),
            "known_net_worth": known_net_worth,
            "complete": valid,
            "investable_assets": show(investable) if investable_ok else None,
        }


def valuation(db: Session, ledgers, day: date, code: str, *, account_type=None, account_id=None,
              rates: Rates | None = None, fallback_rates: Rates | None = None) -> dict:
    selected = [(ledger, member) for ledger, member in ledgers if not ledger.archived_at or ledger.archived_at > day]
    latest = select(Snapshot.id).where(Snapshot.account_id == Account.id, Snapshot.snapshot_date <= day).order_by(
        Snapshot.snapshot_date.desc(),
    ).limit(1).correlate(Account).scalar_subquery()
    query = select(Account, Snapshot).outerjoin(Snapshot, Snapshot.id == latest).where(
        Account.ledger_id.in_([ledger.id for ledger, _ in selected]),
        Account.opened_on.is_(None) | (Account.opened_on <= day),
        Account.archived_at.is_(None) | (Account.archived_at > day),
    )
    if account_type:
        query = query.where(Account.type == account_type)
    if account_id is not None:
        query = query.where(Account.id == account_id)
    rates = rates if rates is not None else Rates(db, day)
    factors: dict = {}
    grouped: dict = defaultdict(list)
    all_rows: list = []
    zero = decimal_text(quantize(Decimal(0), code))
    for account, snapshot in db.execute(query.order_by(Account.sort_order, Account.id)):
        row = {"id": account.id, "ledger_id": account.ledger_id, "name": account.name,
               "type": account.type, "institution": account.institution, "is_investable": account.is_investable,
               "rate": None, "rate_path": []}
        if snapshot is None:
            row.update(currency=None, snapshot_date=None, original="0", converted=zero, status="MISSING", issue=None)
        else:
            if snapshot.currency not in factors:
                rate, path = rates.factor(snapshot.currency, code)
                if rate is None and fallback_rates is not None:
                    rate, path = fallback_rates.factor(snapshot.currency, code)
                factors[snapshot.currency] = rate, path
            rate, path = factors[snapshot.currency]
            original = as_major(snapshot.balance, snapshot.currency)
            row.update(currency=snapshot.currency, snapshot_date=snapshot.snapshot_date, original=decimal_text(original),
                       converted=None, status="UPDATED" if snapshot.snapshot_date == day else "CARRIED_FORWARD",
                       issue="MISSING_RATE" if rate is None else None, rate_path=path)
            if rate is not None:
                row.update(converted=decimal_text(converted(original, rate, code)), rate=decimal_text(rate))
            elif not original:
                row.update(converted=zero, issue=None)
        grouped[account.ledger_id].append(row)
        all_rows.append(row)
    return {
        "date": day, "currency": code, **totals(all_rows, code), "accounts": all_rows,
        "ledgers": [
            {"id": ledger.id, "name": ledger.name, "type": ledger.type, "icon": ledger.icon, "color": ledger.color,
             "is_hidden": member.is_hidden if member else False,
             **totals(grouped[ledger.id], code), "accounts": grouped[ledger.id]}
            for ledger, member in selected
        ],
        "issues": [
            {"account_id": row["id"], "account": row["name"], "currency": row["currency"],
             "target_currency": code, "date": day, "issue": row["issue"]}
            for row in all_rows if row["issue"]
        ],
    }


def _finance_rows(db: Session, ids: list[int], start: date, end: date, *,
                  account_id: int | None = None, account_type: str | None = None) -> list[FinancialRecord]:
    # A declared current-month summary is visible from the date it was entered.
    # Closed months use their full-period totals, even when entered retrospectively.
    recorded_by = datetime.combine(end, time.max)
    query = select(FinancialRecord).where(
        FinancialRecord.ledger_id.in_(ids), FinancialRecord.voided_at.is_(None), or_(
            FinancialRecord.record_date.between(start, end),
            and_(FinancialRecord.granularity == "MONTHLY", FinancialRecord.period_start.between(start, end),
                 FinancialRecord.created_at <= recorded_by),
        ),
    )
    if account_id is not None:
        query = query.where(FinancialRecord.account_id == account_id)
    if account_type:
        query = query.join(Account, FinancialRecord.account_id == Account.id).where(Account.type == account_type)
    rows = list(db.scalars(query.order_by(FinancialRecord.id)))
    monthly = {(r.ledger_id, r.period_start, r.record_type, r.currency, r.category) for r in rows
               if r.granularity == "MONTHLY" and r.period_start >= start}
    selected = []
    for row in rows:
        if row.granularity == "MONTHLY":
            if row.period_start < start:
                continue
        else:
            key = (row.ledger_id, row.record_date.replace(day=1), row.record_type, row.currency)
            if (*key, row.category) in monthly or (*key, "") in monthly:
                continue
        selected.append(row)
    return selected


def _summarize_finance(db: Session, rows: list[FinancialRecord], end: date, code: str, rates_by_day: dict) -> dict:
    totals_by_type: dict = defaultdict(Decimal)
    classified: dict = defaultdict(Decimal)
    known_types = set()
    missing_types = set()
    missing_rates = []
    with localcontext() as arithmetic:
        arithmetic.prec = 384
        for row in rows:
            known_types.add(row.record_type)
            valued_on = min(row.record_date, end)
            if valued_on not in rates_by_day:
                rates_by_day[valued_on] = Rates(db, valued_on)
            rate, _ = rates_by_day[valued_on].factor(row.currency, code)
            if rate is None:
                missing_types.add(row.record_type)
                missing_rates.append({"record_id": row.id, "record_type": row.record_type,
                                      "currency": row.currency, "target_currency": code, "date": valued_on})
                continue
            amount = converted(as_major(row.amount, row.currency), rate, code)
            totals_by_type[row.record_type] += amount
            classified[(row.record_type, row.category)] += amount

        def net(plus: str, minus: str | None = None):
            types = {plus, minus} - {None}
            if types & known_types and not types & missing_types:
                return totals_by_type[plus] - (totals_by_type[minus] if minus else 0)
            return None

        def show(value):
            return decimal_text(quantize(value, code)) if value is not None else None

        income, expense = net("INCOME"), net("EXPENSE")
        savings = income - expense if income is not None and expense is not None else None
        return {
            "recorded_income": show(income), "recorded_expense": show(expense),
            "recorded_investment_pl": show(net("INVESTMENT_GAIN", "INVESTMENT_LOSS")),
            "net_transfer": show(net("TRANSFER_IN", "TRANSFER_OUT")), "adjustments": show(net("ADJUSTMENT")),
            "recorded_savings": show(savings),
            "savings_rate": decimal_text((savings / income).quantize(Decimal("0.0001")))
            if savings is not None and income > 0 else None,
            "by_category": [{"record_type": kind, "category": category, "amount": show(amount)}
                            for (kind, category), amount in sorted(classified.items())],
            "missing_rates": missing_rates,
        }


def finance_totals(db: Session, ids: list[int], start: date, end: date, code: str, *,
                   account_id: int | None = None, account_type: str | None = None) -> dict:
    rows = _finance_rows(db, ids, start, end, account_id=account_id, account_type=account_type)
    return _summarize_finance(db, rows, end, code, {})


def cash_flow_history(db: Session, ids: list[int], periods: list[tuple[date, date]], code: str, *,
                      account_id: int | None = None, account_type: str | None = None):
    ends = [end for _, end in periods]
    rows = _finance_rows(db, ids, periods[0][0], ends[-1], account_id=account_id, account_type=account_type)
    grouped: dict[int, list[FinancialRecord]] = defaultdict(list)
    for row in rows:
        # A monthly summary is counted once at month end, or at the report end for an open month.
        grouped[bisect_left(ends, min(row.record_date, ends[-1]))].append(row)
    rates_by_day: dict = {}
    for index, end in enumerate(ends):
        if index in grouped:
            totals = _summarize_finance(db, grouped[index], end, code, rates_by_day)
            yield totals["recorded_income"], totals["recorded_expense"]
        else:
            yield None, None


def months(start: date, end: date):
    day = start.replace(day=1)
    while day <= end:
        last = day.replace(day=monthrange(day.year, day.month)[1])
        yield max(day, start), min(last, end)
        if last >= end:
            break
        day = last + timedelta(days=1)


def report_periods(start: date, end: date, granularity: HistoryGranularity):
    if granularity == "month":
        yield from months(start, end)
        return
    while start <= end:
        if granularity == "year":
            last = min(start.replace(month=12, day=31), end)
        elif granularity == "quarter":
            month = ((start.month - 1) // 3 + 1) * 3
            last = min(start.replace(month=month, day=monthrange(start.year, month)[1]), end)
        elif granularity == "week":
            last = start + timedelta(days=min(6 - start.weekday(), (end - start).days))
        else:
            last = start
        yield start, last
        if last == end:
            break
        start = last + timedelta(days=1)


def asset_allocations(report: dict, *, include_shares: bool = False) -> dict:
    ledgers = {item["id"]: item for item in report["ledgers"]}
    assets = [row for row in report["accounts"] if Decimal(row["original"]) > 0]
    dimensions = {
        "ledger": lambda row: ledgers[row["ledger_id"]]["name"],
        "ledger_type": lambda row: ledgers[row["ledger_id"]]["type"],
        "account": lambda row: row["name"],
        "account_type": lambda row: row["type"],
        "currency": lambda row: row["currency"] or "",
        "institution": lambda row: row["institution"],
        "investable": lambda row: "INVESTABLE" if row["is_investable"] else "NON_INVESTABLE",
    }
    result = {}
    with localcontext() as arithmetic:
        arithmetic.prec = 384
        for dimension, key in dimensions.items():
            groups: dict = defaultdict(list)
            for row in assets:
                groups[key(row)].append(row["converted"])
            amounts = {
                name: sum(map(Decimal, values), Decimal(0)) if all(value is not None for value in values) else None
                for name, values in groups.items()
            }
            total = (sum(amounts.values(), Decimal(0))
                     if include_shares and all(value is not None for value in amounts.values()) else None)
            items = []
            for name, amount in amounts.items():
                item = {"name": name, "amount": decimal_text(amount) if amount is not None else None}
                if include_shares:
                    item["share"] = (decimal_text((amount / total).quantize(Decimal("0.000000000001")))
                                     if total and amount is not None else None)
                items.append(item)
            result[dimension] = items
    return result
