from datetime import date

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import delete, func, select, update

from ..models import Account, FinancialRecord, Ledger, Membership, Snapshot, User
from ..schemas import AccountData, Archive, LedgerData, LedgerPreferences, MemberData, NewAccount
from ..security import DB, OWNERS, WRITERS, Viewer, account_access, ledger_access, other_active_owners
from ..services.entries import add_account, add_ledger, latest_snapshot, money_values, values

router = APIRouter(tags=["Ledgers and accounts"])


def ledger_card(db: DB, ledger: Ledger, member: Membership):
    return {
        **values(ledger), "role": member.role, "include_in_total": member.include_in_total,
        "is_hidden": member.is_hidden, "sort_order": member.sort_order,
        "member_count": db.scalar(select(func.count()).select_from(Membership).join(User).where(
            Membership.ledger_id == ledger.id, User.is_active.is_(True),
        )),
        "account_count": db.scalar(select(func.count()).select_from(Account).where(Account.ledger_id == ledger.id)),
    }


@router.get("/ledgers")
def list_ledgers(db: DB, user: Viewer, include_archived: bool = False):
    query = select(Ledger, Membership).join(Membership).where(Membership.user_id == user.id)
    if not include_archived:
        query = query.where(Ledger.is_archived.is_(False))
    return [ledger_card(db, ledger, member) for ledger, member in db.execute(
        query.order_by(Membership.sort_order, Ledger.name, Ledger.id),
    )]


@router.post("/ledgers", status_code=201)
def create_ledger(item: LedgerData, db: DB, user: Viewer):
    row = add_ledger(db, user, item)
    db.commit()
    return ledger_card(db, row, db.get(Membership, (user.id, row.id)))


@router.get("/ledgers/{ledger_id}")
def get_ledger(ledger_id: int, db: DB, user: Viewer):
    ledger, member = ledger_access(db, user, ledger_id)
    return ledger_card(db, ledger, member)


@router.put("/ledgers/{ledger_id}")
def edit_ledger(ledger_id: int, item: LedgerData, db: DB, user: Viewer):
    row, member = ledger_access(db, user, ledger_id, roles=OWNERS)
    for key, value in item.model_dump().items():
        setattr(row, key, value)
    db.commit()
    return ledger_card(db, row, member)


@router.put("/ledgers/{ledger_id}/preferences")
def preferences(ledger_id: int, item: LedgerPreferences, db: DB, user: Viewer):
    row, member = ledger_access(db, user, ledger_id)
    for key, value in item.model_dump().items():
        setattr(member, key, value)
    db.commit()
    return ledger_card(db, row, member)


def check_archive(db: DB, account: Account, confirm: bool):
    if account.is_archived or confirm:
        return
    snapshot = latest_snapshot(db, account.id, date.today())
    if snapshot is not None and snapshot.balance != 0:
        raise HTTPException(409, "Explicitly confirm removing accounts with nonzero balances from current totals")


@router.post("/ledgers/{ledger_id}/archive")
def archive_ledger(ledger_id: int, item: Archive, db: DB, user: Viewer):
    row, member = ledger_access(db, user, ledger_id, roles=OWNERS)
    if not row.is_archived:
        for account in db.scalars(select(Account).where(Account.ledger_id == row.id)):
            check_archive(db, account, item.confirm_nonzero)
        row.is_archived = True
        row.archived_at = date.today()
        db.commit()
    return ledger_card(db, row, member)


@router.delete("/ledgers/{ledger_id}", status_code=204)
def delete_ledger(ledger_id: int, db: DB, user: Viewer):
    row, _ = ledger_access(db, user, ledger_id, roles=OWNERS)
    accounts = select(Account.id).where(Account.ledger_id == row.id)
    db.execute(delete(Snapshot).where(Snapshot.account_id.in_(accounts)))
    db.execute(delete(FinancialRecord).where(FinancialRecord.ledger_id == row.id))
    db.execute(delete(Account).where(Account.ledger_id == row.id))
    db.execute(delete(Membership).where(Membership.ledger_id == row.id))
    db.delete(row)
    db.commit()


@router.get("/ledgers/{ledger_id}/members")
def members(ledger_id: int, db: DB, user: Viewer):
    ledger_access(db, user, ledger_id)
    return [{"username": member.username, "display_name": member.display_name,
             "role": link.role, "is_active": member.is_active}
            for link, member in db.execute(select(Membership, User).join(User).where(
                Membership.ledger_id == ledger_id,
            ).order_by(User.username))]


@router.put("/ledgers/{ledger_id}/members/{username}")
def add_or_edit_member(ledger_id: int, username: str, item: MemberData, db: DB, user: Viewer):
    ledger_access(db, user, ledger_id, roles=OWNERS)
    target = db.scalar(select(User).where(User.username == username.lower(), User.is_active.is_(True)))
    if not target:
        raise HTTPException(404, "Active user not found")
    row = db.get(Membership, (target.id, ledger_id))
    if row and row.role == "OWNER" and item.role != "OWNER" and not other_active_owners(db, ledger_id, target.id):
        raise HTTPException(409, "A ledger must keep an active owner")
    if row:
        row.role = item.role
    else:
        db.add(Membership(user_id=target.id, ledger_id=ledger_id, role=item.role))
    db.commit()
    return {"username": target.username, "role": item.role}


@router.delete("/ledgers/{ledger_id}/members/{username}", status_code=204)
def remove_member(ledger_id: int, username: str, db: DB, user: Viewer):
    ledger_access(db, user, ledger_id, roles=OWNERS)
    row = db.scalar(select(Membership).join(User).where(
        Membership.ledger_id == ledger_id, User.username == username.lower(),
    ))
    if not row:
        raise HTTPException(404, "Member not found")
    if row.role == "OWNER" and not other_active_owners(db, ledger_id, row.user_id):
        raise HTTPException(409, "A ledger must keep an active owner")
    db.delete(row)
    db.commit()


def account_view(db: DB, account: Account, role: str):
    snapshot = latest_snapshot(db, account.id, date.today())
    return {**values(account), "role": role, "latest": money_values(snapshot) if snapshot else None}


@router.get("/accounts")
def list_accounts(db: DB, user: Viewer, ledger_id: int | None = None, include_archived: bool = False,
                  offset: int = Query(0, ge=0), limit: int = Query(500, ge=1, le=500)):
    query = select(Account, Membership.role).select_from(Account).join(Ledger, Ledger.id == Account.ledger_id).join(
        Membership, Membership.ledger_id == Account.ledger_id,
    ).where(Membership.user_id == user.id)
    if ledger_id is not None:
        ledger_access(db, user, ledger_id)
        query = query.where(Account.ledger_id == ledger_id)
    if not include_archived:
        query = query.where(Account.is_archived.is_(False), Ledger.is_archived.is_(False))
    return [account_view(db, row, role) for row, role in db.execute(
        query.order_by(Account.ledger_id, Account.sort_order, Account.id).offset(offset).limit(limit),
    )]


@router.post("/accounts", status_code=201)
def create_account(item: NewAccount, db: DB, user: Viewer):
    data = AccountData(**item.model_dump(exclude={"ledger_id"}))
    row = add_account(db, user, item.ledger_id, data)
    db.commit()
    return account_view(db, row, db.get(Membership, (user.id, row.ledger_id)).role)


@router.get("/accounts/{account_id}")
def get_account(account_id: int, db: DB, user: Viewer):
    row = account_access(db, user, account_id)
    return account_view(db, row, db.get(Membership, (user.id, row.ledger_id)).role)


@router.put("/accounts/{account_id}")
def edit_account(account_id: int, item: AccountData, db: DB, user: Viewer):
    row = account_access(db, user, account_id, roles=WRITERS)
    if row.is_archived:
        raise HTTPException(409, "Archived account")
    first = db.scalar(select(Snapshot).where(Snapshot.account_id == row.id).order_by(Snapshot.snapshot_date).limit(1))
    if item.opened_on and (item.opened_on > date.today() or (first and item.opened_on > first.snapshot_date)):
        raise HTTPException(422, "Opening date must precede existing snapshots and cannot be in the future")
    fields = {**item.model_dump(), "currency": item.currency or row.currency}
    for key, value in fields.items():
        setattr(row, key, value)
    db.commit()
    return account_view(db, row, db.get(Membership, (user.id, row.ledger_id)).role)


@router.post("/accounts/{account_id}/archive")
def archive_account(account_id: int, item: Archive, db: DB, user: Viewer):
    row = account_access(db, user, account_id, roles=WRITERS)
    if not row.is_archived:
        check_archive(db, row, item.confirm_nonzero)
        row.is_archived = True
        row.archived_at = date.today()
        db.commit()
    return account_view(db, row, db.get(Membership, (user.id, row.ledger_id)).role)


@router.delete("/accounts/{account_id}", status_code=204)
def delete_account(account_id: int, db: DB, user: Viewer):
    row = account_access(db, user, account_id, roles=WRITERS)
    db.execute(update(FinancialRecord).where(FinancialRecord.account_id == row.id).values(account_id=None))
    db.execute(delete(Snapshot).where(Snapshot.account_id == row.id))
    db.delete(row)
    db.commit()
