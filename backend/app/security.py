import hashlib
import os
import secrets
from datetime import timedelta
from typing import Annotated

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import Cookie, Depends, HTTPException, Request, Response
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from .config import SERVER_MODE
from .db import get_db
from .models import Account, Ledger, LoginLimit, LoginSession, Membership, User, now

DB = Annotated[Session, Depends(get_db)]
COOKIE = "wealth_session"
LIFETIME = timedelta(days=7)
passwords = PasswordHasher()
DUMMY_HASH = passwords.hash(secrets.token_urlsafe(32))


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def verify(encoded: str, password: str) -> bool:
    try:
        return passwords.verify(encoded, password)
    except VerificationError:
        return False


def get_user(db: DB, wealth_session: Annotated[str | None, Cookie()] = None) -> User:
    if wealth_session and len(wealth_session) <= 64:
        user = db.scalar(select(User).join(LoginSession).where(
            LoginSession.token_hash == digest(wealth_session),
            LoginSession.expires_at > now(), User.is_active.is_(True),
        ))
        if user:
            return user
    raise HTTPException(401, "Sign in to continue")


Viewer = Annotated[User, Depends(get_user)]


def require_admin(user: Viewer) -> User:
    if not user.is_admin:
        raise HTTPException(403, "System administrator required")
    return user


Admin = Annotated[User, Depends(require_admin)]


def start_session(db: Session, request: Request, response: Response, user: User) -> None:
    previous = request.cookies.get(COOKIE)
    if previous and len(previous) <= 64:
        db.execute(delete(LoginSession).where(LoginSession.token_hash == digest(previous)))
    db.execute(delete(LoginSession).where(LoginSession.expires_at <= now()))
    token = secrets.token_urlsafe(32)
    db.add(LoginSession(token_hash=digest(token), user_id=user.id, expires_at=now() + LIFETIME))
    response.set_cookie(COOKIE, token, max_age=int(LIFETIME.total_seconds()), httponly=True,
                        secure=SERVER_MODE, samesite="strict", path="/")


def consume_login_attempt(db: Session, request: Request, username: str) -> None:
    instant = now()
    db.execute(delete(LoginLimit).where(LoginLimit.reset_at <= instant))
    ip = request.client.host if request.client else "unknown"
    for key, limit in [(f"address:{ip}", 30), (f"username:{username}", 8)]:
        row = db.get(LoginLimit, key)
        if row and row.attempts >= limit:
            raise HTTPException(429, "Try again later",
                                headers={"Retry-After": str(max(1, int((row.reset_at - instant).total_seconds())))})
        if row:
            row.attempts += 1
        else:
            db.add(LoginLimit(key=key, attempts=1, reset_at=instant + timedelta(minutes=5)))


def check_setup_token(value: str) -> None:
    expected = os.getenv("SETUP_TOKEN", "")
    if SERVER_MODE and len(expected) < 32:
        raise HTTPException(503, "Configure a random SETUP_TOKEN of at least 32 characters")
    if expected and not secrets.compare_digest(expected.encode(), value.encode()):
        raise HTTPException(403, "Invalid setup token")


def ledger_access(db: Session, user: User, ledger_id: int, *, roles=()) -> tuple[Ledger, Membership]:
    result = db.execute(select(Ledger, Membership).join(Membership).where(
        Ledger.id == ledger_id, Membership.user_id == user.id,
    )).one_or_none()
    if result is None:
        raise HTTPException(404, "Ledger not found")
    ledger, member = result
    if roles and member.role not in roles:
        raise HTTPException(403, "Insufficient ledger permissions")
    return ledger, member


WRITERS = ("OWNER", "EDITOR")
OWNERS = ("OWNER",)


def account_access(db: Session, user: User, account_id: int, *, roles=()) -> Account:
    account = db.scalar(select(Account).join(Membership, Membership.ledger_id == Account.ledger_id).where(
        Account.id == account_id, Membership.user_id == user.id,
    ))
    if not account:
        raise HTTPException(404, "Account not found")
    ledger_access(db, user, account.ledger_id, roles=roles)
    return account


def other_active_owners(db: Session, ledger_id: int, user_id: int) -> int:
    return db.scalar(select(func.count()).select_from(Membership).join(User).where(
        Membership.ledger_id == ledger_id, Membership.user_id != user_id,
        Membership.role == "OWNER", User.is_active.is_(True),
    ))
