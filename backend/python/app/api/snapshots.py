from datetime import date

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import literal, select

from .decimal_route import DecimalRoute
from ..models import Account, Ledger, Membership, Snapshot, User
from ..schemas import SnapshotBatch, SnapshotData
from ..security import DB, WRITERS, Viewer, ledger_access
from ..services.entries import latest_snapshot, money_values, save_snapshot, snapshot_account_access, snapshot_fields, values
from ..services.money import as_major, decimal_text, quantize
from ..services.reporting import pick_ledgers, valuation

router = APIRouter(route_class=DecimalRoute, tags=["Snapshots"])


def snapshot_scope(query, user: User):
    if user.is_admin:
        return query
    return query.join(Membership, Membership.ledger_id == Account.ledger_id).where(Membership.user_id == user.id)


@router.get("/snapshots/accounts")
def snapshot_accounts(db: DB, user: Viewer):
    writable = literal(True) if user.is_admin else Membership.role.in_(WRITERS)
    query = snapshot_scope(select(Account, Ledger, writable).select_from(Account).join(Ledger), user)
    return [{"id": account.id, "name": account.name, "ledger_id": ledger.id, "ledger_name": ledger.name,
             "currency": account.currency, "ledger_base_currency": ledger.base_currency, "can_write": can_write,
             "opened_on": account.opened_on, "archived_at": account.archived_at,
             "ledger_archived_at": ledger.archived_at}
            for account, ledger, can_write in db.execute(query.order_by(Ledger.name, Ledger.id, Account.name, Account.id))]


@router.get("/snapshots/draft")
def snapshot_draft(db: DB, user: Viewer, day: date):
    if day > date.today():
        raise HTTPException(422, "Snapshot date cannot be in the future")
    query = snapshot_scope(select(Account, Ledger.name, Ledger.base_currency).select_from(Account).join(Ledger), user)
    if not user.is_admin:
        query = query.where(Membership.role.in_(WRITERS)).order_by(Membership.sort_order)
    query = query.where(
        (Account.opened_on.is_(None) | (Account.opened_on <= day)),
        (Account.archived_at.is_(None) | (Account.archived_at > day)),
        (Ledger.archived_at.is_(None) | (Ledger.archived_at > day)),
    ).order_by(Ledger.name, Account.sort_order, Account.id)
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
              offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=500),
              paginate_by_date: bool = False):
    query = snapshot_scope(select(Snapshot).join(Account), user)
    if account_id is not None:
        snapshot_account_access(db, user, account_id)
        query = query.where(Snapshot.account_id == account_id)
    if ledger_id is not None:
        if not user.is_admin:
            ledger_access(db, user, ledger_id)
        elif db.get(Ledger, ledger_id) is None:
            raise HTTPException(404, "Ledger not found")
        query = query.where(Account.ledger_id == ledger_id)
    if start:
        query = query.where(Snapshot.snapshot_date >= start)
    if end:
        query = query.where(Snapshot.snapshot_date <= end)
    if paginate_by_date:
        dates = (query.with_only_columns(Snapshot.snapshot_date).distinct()
                 .order_by(Snapshot.snapshot_date.desc()).offset(offset).limit(limit).subquery())
        query = query.join(dates, dates.c.snapshot_date == Snapshot.snapshot_date)
    else:
        query = query.offset(offset).limit(limit)
    query = query.order_by(Snapshot.snapshot_date.desc(), Snapshot.id.desc())
    return [money_values(row) for row in db.scalars(query)]


@router.post("/snapshots/batch")
def batch(item: SnapshotBatch, db: DB, user: Viewer):
    keys = {(row.account_id, row.snapshot_date) for row in item.items}
    if len(keys) != len(item.items):
        raise HTTPException(422, "Duplicate account and date in the batch")
    result = [save_snapshot(db, user, row, confirm=item.confirm_changes) for row in item.items]
    db.commit()
    return [money_values(row) for row in result]


@router.post("/snapshots/preview")
def preview(item: SnapshotBatch, db: DB, user: Viewer):
    days = {row.snapshot_date for row in item.items}
    if len(days) != 1 or len({row.account_id for row in item.items}) != len(item.items):
        raise HTTPException(422, "Preview requires one date and unique accounts")
    accounts = [snapshot_account_access(db, user, row.account_id, roles=WRITERS) for row in item.items]
    ledger_ids = {row.ledger_id for row in accounts}
    if user.is_admin:
        ledgers = db.scalars(select(Ledger).where(Ledger.id.in_(ledger_ids)).order_by(Ledger.name, Ledger.id))
        selected = [(ledger, db.get(Membership, (user.id, ledger.id))) for ledger in ledgers]
    else:
        selected = pick_ledgers(db, user, list(ledger_ids))
    day = next(iter(days))
    with db.begin_nested() as savepoint:
        changes = []
        for row in item.items:
            save_snapshot(db, user, row, confirm=True)
            prior = latest_snapshot(db, row.account_id, day, previous=True)
            change = None
            if prior is None:
                change = decimal_text(quantize(row.balance, row.currency))
            elif prior.currency == row.currency:
                change = decimal_text(row.balance - as_major(prior.balance, prior.currency))
            changes.append({"id": row.account_id, "change": change})
        summaries = []
        for ledger, member in selected:
            result = valuation(db, [(ledger, member)], day, ledger.base_currency)
            summaries.append({**result["ledgers"][0], "currency": ledger.base_currency})
        savepoint.rollback()
        return {"ledgers": summaries, "changes": changes}


def scoped_snapshot(db: DB, user: User, snapshot_id: int, *, write: bool = False) -> Snapshot:
    row = db.scalar(snapshot_scope(select(Snapshot).join(Account), user).where(Snapshot.id == snapshot_id))
    if row is None:
        raise HTTPException(404, "Snapshot not found")
    if write:
        snapshot_account_access(db, user, row.account_id, roles=WRITERS)
    return row


@router.post("/snapshots", status_code=201)
def create_snapshot(item: SnapshotData, db: DB, user: Viewer):
    row = Snapshot(**snapshot_fields(db, user, item), created_by=user.id)
    db.add(row)
    db.commit()
    return money_values(row)


@router.get("/snapshots/{snapshot_id}")
def get_snapshot(snapshot_id: int, db: DB, user: Viewer):
    row = scoped_snapshot(db, user, snapshot_id)
    return {**money_values(row), "creator_name": db.get(User, row.created_by).display_name}


@router.put("/snapshots/{snapshot_id}")
def edit_snapshot(snapshot_id: int, item: SnapshotData, db: DB, user: Viewer):
    row = scoped_snapshot(db, user, snapshot_id, write=True)
    for key, value in snapshot_fields(db, user, item, existing=row).items():
        setattr(row, key, value)
    db.commit()
    return money_values(row)


@router.delete("/snapshots/{snapshot_id}", status_code=204)
def delete_snapshot(snapshot_id: int, db: DB, user: Viewer):
    db.delete(scoped_snapshot(db, user, snapshot_id, write=True))
    db.commit()
