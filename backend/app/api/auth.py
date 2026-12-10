from fastapi import APIRouter, HTTPException, Request, Response
from sqlalchemy import delete, func, select
from sqlalchemy.engine import Engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..bootstrap import CredentialSetupError, configured_password, initial_password
from ..config import DEFAULT_CURRENCY, DEFAULT_LANGUAGE
from ..models import LoginSession, Membership, User
from ..schemas import (
    PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, Credentials, LanguagePreference, NewUser, PasswordChange, Profile,
)
from ..security import (
    Admin, COOKIE, DB, DUMMY_HASH, Viewer, consume_login_attempt,
    digest, other_active_owners, passwords, start_session, verify,
)

router = APIRouter(tags=["Authentication"])


def public_user(user: User) -> dict:
    return {key: getattr(user, key) for key in
            ("id", "username", "display_name", "base_currency", "language", "is_admin", "is_active")}


def create_user(db: DB, item: NewUser, *, admin: bool = False) -> User:
    if db.scalar(select(User.id).where(User.username == item.username)):
        raise HTTPException(409, "Username already exists")
    fields = item.model_dump(exclude={"password"})
    row = User(**fields, password_hash=passwords.hash(item.password), is_admin=admin)
    db.add(row)
    db.flush()
    return row


def initialize_admin(engine: Engine) -> None:
    with Session(engine) as db:
        if engine.dialect.name == "sqlite":
            db.connection().exec_driver_sql("BEGIN IMMEDIATE")
        configured = configured_password("ADMIN_PASSWORD")
        if db.scalar(select(User.id).limit(1)):
            if not configured and db.scalar(select(User.id).where(User.username == "admin")) is not None:
                raise CredentialSetupError("The existing admin account needs its original ADMIN_PASSWORD in .env.")
            return

        password = configured or initial_password("ADMIN_PASSWORD")
        if not PASSWORD_MIN_LENGTH <= len(password) <= PASSWORD_MAX_LENGTH:
            raise RuntimeError(
                f"Set ADMIN_PASSWORD to {PASSWORD_MIN_LENGTH}–{PASSWORD_MAX_LENGTH} characters before first startup"
            )
        try:
            create_user(db, NewUser(username="admin", display_name="Admin", password=password), admin=True)
            db.commit()
        except (IntegrityError, HTTPException):
            db.rollback()
            if db.scalar(select(User.id).where(User.username == "admin")):
                return
            raise


@router.get("/auth/status")
def status(db: DB):
    return {"initialized": bool(db.scalar(select(User.id).limit(1))),
            "default_currency": DEFAULT_CURRENCY, "default_language": DEFAULT_LANGUAGE}


@router.post("/auth/login")
def login(item: Credentials, db: DB, request: Request, response: Response):
    consume_login_attempt(db, request, item.username)
    row = db.scalar(select(User).where(User.username == item.username))
    if not verify(row.password_hash if row else DUMMY_HASH, item.password) or not row or not row.is_active:
        db.commit()
        raise HTTPException(401, "Invalid username or password")
    if passwords.check_needs_rehash(row.password_hash):
        row.password_hash = passwords.hash(item.password)
    start_session(db, request, response, row)
    db.commit()
    return public_user(row)


@router.post("/auth/logout", status_code=204)
def logout(db: DB, request: Request, response: Response):
    token = request.cookies.get(COOKIE)
    if token and len(token) <= 64:
        db.execute(delete(LoginSession).where(LoginSession.token_hash == digest(token)))
    db.commit()
    response.delete_cookie(COOKIE, path="/")


@router.get("/users/me")
def me(user: Viewer):
    return public_user(user)


@router.get("/settings")
def settings(user: Viewer):
    return public_user(user)


@router.put("/users/me")
def update_profile(item: Profile, db: DB, user: Viewer):
    for field, value in item.model_dump().items():
        setattr(user, field, value)
    db.commit()
    return public_user(user)


@router.patch("/users/me/language", status_code=204)
def update_language(item: LanguagePreference, db: DB, user: Viewer):
    user.language = item.language
    db.commit()


@router.put("/users/me/password", status_code=204)
def update_password(item: PasswordChange, db: DB, user: Viewer, request: Request, response: Response):
    if not verify(user.password_hash, item.current_password):
        raise HTTPException(400, "Current password is incorrect")
    user.password_hash = passwords.hash(item.new_password)
    db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
    start_session(db, request, response, user)
    db.commit()


@router.get("/users")
def users(db: DB, admin: Admin, offset: int = 0, limit: int = 100):
    return [public_user(row) for row in db.scalars(select(User).order_by(User.username)
                                                  .offset(max(0, offset)).limit(min(200, max(1, limit))))]


@router.post("/users", status_code=201)
def add_user(item: NewUser, db: DB, admin: Admin):
    row = create_user(db, item)
    db.commit()
    return public_user(row)


@router.patch("/users/{user_id}/active")
def set_active(user_id: int, active: bool, db: DB, admin: Admin):
    row = db.get(User, user_id)
    if not row:
        raise HTTPException(404, "User not found")
    if not active:
        if row.id == admin.id:
            raise HTTPException(409, "Cannot disable the current administrator")
        if row.is_admin and db.scalar(select(func.count()).select_from(User).where(
                User.is_admin.is_(True), User.is_active.is_(True))) <= 1:
            raise HTTPException(409, "An active system administrator is required")
        owner_ledgers = db.scalars(select(Membership.ledger_id).where(
            Membership.user_id == row.id, Membership.role == "OWNER",
        ))
        if any(not other_active_owners(db, ledger_id, row.id) for ledger_id in owner_ledgers):
            raise HTTPException(409, "Assign another active owner for this user's ledgers first")
        db.execute(delete(LoginSession).where(LoginSession.user_id == row.id))
    row.is_active = active
    db.commit()
    return public_user(row)
