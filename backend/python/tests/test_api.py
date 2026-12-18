from contextlib import closing
from datetime import date, datetime, timedelta
from io import BytesIO
from pathlib import Path
from urllib.error import HTTPError, URLError

import pytest
from dotenv import dotenv_values
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook
from sqlalchemy import Column, ForeignKey, MetaData, Table
from sqlalchemy.orm import Session

from app.api.auth import create_user
from app.db import connect_sqlite
from app.maintenance import restore
from app.models import Ledger
from app.schemas import NewUser
from app.services.workbooks import xlsx_bytes
from conftest import HEADERS, PASSWORD

API = "/api"


def test_temporary_settings_do_not_persist_passwords(env_file, monkeypatch):
    from app.bootstrap import CredentialSetupError, initial_password

    env_file.write_bytes(b"APP_NAME=Test\n")
    monkeypatch.setenv("WEALTH_WALLET_ENV_READONLY", "1")
    monkeypatch.delenv("ADMIN_PASSWORD", raising=False)
    with pytest.raises(CredentialSetupError, match="Set ADMIN_PASSWORD"):
        initial_password("ADMIN_PASSWORD")
    monkeypatch.setenv("ADMIN_PASSWORD", PASSWORD)
    assert initial_password("ADMIN_PASSWORD") == PASSWORD
    assert env_file.read_bytes() == b"APP_NAME=Test\n"


def call(client, method, endpoint, *, status=200, **kwargs):
    response = client.request(method, API + endpoint, **kwargs)
    assert response.status_code == status, response.text
    return response


def ledger(admin, name="Family"):
    return call(admin, "POST", "/ledgers", status=201, json={"name": name}).json()["id"]


def account(admin, ledger_id, name="Checking", **kwargs):
    return call(admin, "POST", "/accounts", status=201,
                json={"ledger_id": ledger_id, "name": name, **kwargs}).json()["id"]


def user(admin, username="member"):
    return call(admin, "POST", "/users", status=201, json={
        "username": username, "display_name": username, "password": PASSWORD,
    }).json()


def sign_in(client, username, password=PASSWORD):
    return call(client, "POST", "/auth/login", json={"username": username, "password": password})


def member(admin, ledger_id, role, username="member"):
    return call(admin, "PUT", f"/ledgers/{ledger_id}/members/{username}", json={"role": role})


def snapshot(account_id, amount, day=None, *, currency="CNY"):
    return {"account_id": account_id, "balance": str(amount), "currency": currency,
            "snapshot_date": (day or date.today()).isoformat()}


def quote(admin, base, target, value, day, **kwargs):
    return call(admin, "POST", "/exchange-rates", status=201, json={
        "base_currency": base, "quote_currency": target, "rate": value,
        "rate_date": str(day), "source": "Test", **kwargs,
    }).json()


def test_currency_names_are_available_before_sign_in(app):
    with TestClient(app) as visitor:
        names = call(visitor, "GET", "/currencies/names").json()
        assert names["USD"] == {"en": "US Dollar", "zh-CN": "美元"}


def test_regular_user_can_add_shared_rates_but_cannot_correct_them(app, admin):
    path = "/exchange-rates"
    data = {"base_currency": "USD", "quote_currency": "CNY", "rate": "7.125",
            "rate_date": "2025-01-04", "source": "Test"}
    user(admin)
    with TestClient(app, headers=HEADERS) as another:
        call(another, "POST", path, status=401, json=data)
        sign_in(another, "member")
        saved = call(another, "POST", path, status=201, json=data).json()
        assert {key: saved[key] for key in data} == data
        assert call(another, "POST", path, status=201, json=data).json()["id"] == saved["id"]

        changed = {**data, "rate": "7.25", "confirm_history_change": True}
        duplicate = call(another, "POST", path, status=409, json=changed).json()
        assert duplicate["detail"] == "A quote already exists for this currency pair and date"
        call(another, "POST", path, status=409, json={**data, "base_currency": "CNY", "quote_currency": "USD"})
        correction = {**changed, "correct_id": saved["id"]}
        call(another, "POST", path, status=403, json=correction)
        assert call(admin, "GET", path).json() == [{**saved, "is_current": True}]

    fixed = call(admin, "POST", path, status=201, json=correction).json()
    assert fixed["rate"] == "7.25" and fixed["supersedes_id"] == saved["id"]
    assert call(admin, "GET", path).json() == [{**fixed, "is_current": True}, {**saved, "is_current": False}]


def test_fetch_reference_rate_for_regular_user_without_saving(app, admin, monkeypatch):
    calls = []

    def connect(request, *, timeout):
        calls.append((request.full_url, timeout))
        return BytesIO(b'{"base":"USD","quote":"CNY","date":"2025-01-03","rate":7.1234567890123456}')

    monkeypatch.setattr("app.services.rate_quotes.urlopen", connect)
    path = "/exchange-rates/quote"
    params = {"base_currency": "usd", "quote_currency": "CNY", "day": "2025-01-04"}
    user(admin)
    with TestClient(app, headers=HEADERS) as another:
        call(another, "GET", path, status=401, params=params)
        sign_in(another, "member")
        call(another, "GET", path, status=422, params={**params, "quote_currency": "USD"})
        call(another, "GET", path, status=422, params={**params, "day": date.today() + timedelta(days=1)})
        assert calls == []

        result = call(another, "GET", path, params=params).json()
        assert calls == [("https://api.frankfurter.dev/v2/rate/USD/CNY?date=2025-01-04", 5)]
        assert result == {"base_currency": "USD", "quote_currency": "CNY", "rate_date": "2025-01-03",
                          "rate": "7.1234567890123456", "source": "Frankfurter"}
        assert call(another, "GET", "/exchange-rates").json() == []
        saved = call(another, "POST", "/exchange-rates", status=201, json=result).json()
        assert {key: saved[key] for key in result} == result


def test_reference_rate_handles_provider_failures(admin, monkeypatch):
    path = "/exchange-rates/quote"
    params = {"base_currency": "USD", "quote_currency": "CNY", "day": "2025-01-04"}

    def no_quote(request, *, timeout):
        raise HTTPError(request.full_url, 404, "Not found", None, BytesIO())

    def unreachable(request, *, timeout):
        raise URLError("unreachable")

    monkeypatch.setattr("app.services.rate_quotes.urlopen", no_quote)
    call(admin, "GET", path, status=404, params=params)
    monkeypatch.setattr("app.services.rate_quotes.urlopen", unreachable)
    call(admin, "GET", path, status=502, params=params)
    for body in (b'not json', b'{"base":"EUR","quote":"CNY","date":"2025-01-03","rate":7}',
                 b'{"base":"USD","quote":"CNY","date":"2025-01-05","rate":7}'):
        monkeypatch.setattr("app.services.rate_quotes.urlopen", lambda *args, **kwargs: BytesIO(body))
        call(admin, "GET", path, status=502, params=params)
    assert call(admin, "GET", "/exchange-rates").json() == []


def test_auth_password_session_and_csrf(app, admin):
    with TestClient(app) as visitor, TestClient(app, headers=HEADERS) as another:
        assert call(visitor, "GET", "/auth/status").json()["initialized"]
        assert call(visitor, "GET", "/health").json()["status"] == "ok"
        call(visitor, "GET", "/ledgers", status=401)
        call(visitor, "GET", "/currencies", status=401)
        call(visitor, "POST", "/auth/login", status=403, json={"username": "admin", "password": PASSWORD})
        assert "/api/auth/setup" not in visitor.get("/openapi.json").json()["paths"]
        session = sign_in(another, "admin")
        assert "HttpOnly" in session.headers["Set-Cookie"]
        call(admin, "PUT", "/users/me", json={"display_name": "Updated", "base_currency": "JPY", "language": "en"})
        settings = call(admin, "GET", "/settings").json()
        assert settings["base_currency"] == "JPY"
        assert settings["display_name"] == "Updated"
        assert settings["username"] == "admin" and settings["is_admin"]
        call(admin, "PUT", "/users/me/password", status=204,
             json={"current_password": PASSWORD, "new_password": "a-different-password"})
        call(another, "GET", "/users/me", status=401)
        call(admin, "GET", "/users/me")
        call(admin, "POST", "/auth/logout", status=204)
        call(admin, "GET", "/users/me", status=401)
        call(admin, "POST", "/auth/login", status=401, json={"username": "admin", "password": PASSWORD})
        assert sign_in(admin, "admin", "a-different-password").json()["display_name"] == "Updated"


def test_first_start_creates_admin_once(app, env_file, monkeypatch, capsys):
    monkeypatch.delenv("ADMIN_PASSWORD")
    env_file.write_text("APP_NAME=Test wallet\nADMIN_PASSWORD=\n", encoding="utf-8")
    with TestClient(app, headers=HEADERS) as visitor:
        settings = dotenv_values(env_file)
        assert settings["APP_NAME"] == "Test wallet"
        initial_password = settings["ADMIN_PASSWORD"]
        assert initial_password and initial_password not in capsys.readouterr().out
        profile = sign_in(visitor, "admin", initial_password).json()
        assert profile["is_admin"] and profile["is_active"]
        assert profile["display_name"] == "Administrator"
        assert call(visitor, "GET", "/users").json() == [profile]
        assert call(visitor, "GET", "/ledgers").json() == []

    with TestClient(app, headers=HEADERS) as visitor:
        assert capsys.readouterr().out == ""
        assert sign_in(visitor, "admin", initial_password).json() == profile
        assert call(visitor, "GET", "/users").json() == [profile]


def test_existing_admin_without_password_prompts_and_keeps_account(app, env_file, monkeypatch):
    with TestClient(app, headers=HEADERS) as visitor:
        original = sign_in(visitor, "admin").json()

    monkeypatch.delenv("ADMIN_PASSWORD")
    with pytest.raises(RuntimeError, match="original ADMIN_PASSWORD"), TestClient(app):
        pass
    assert not env_file.exists()

    monkeypatch.setenv("ADMIN_PASSWORD", PASSWORD)
    with TestClient(app, headers=HEADERS) as visitor:
        assert sign_in(visitor, "admin").json() == original


def test_only_admin_can_create_users_and_new_passwords_require_eight_characters(app, admin):
    candidate = {"username": "member", "display_name": "Member", "password": "12345678"}
    with TestClient(app, headers=HEADERS) as visitor:
        assert "/api/auth/register" not in visitor.get("/openapi.json").json()["paths"]
        assert visitor.post("/api/auth/register", json=candidate).status_code in (404, 405)
        call(visitor, "POST", "/users", status=401, json=candidate)
        call(admin, "POST", "/users", status=422, json={**candidate, "password": "1234567"})
        created = call(admin, "POST", "/users", status=201, json=candidate).json()
        assert created["is_admin"] is False
        assert sign_in(visitor, "member", candidate["password"]).json() == created
        call(visitor, "POST", "/users", status=403, json={**candidate, "username": "another"})
        call(visitor, "GET", "/users", status=403)

        change = {"current_password": candidate["password"], "new_password": "词!空 格?🙂"}
        call(visitor, "PUT", "/users/me/password", status=422, json=change)
        new_password = change["new_password"] + "#"
        call(visitor, "PUT", "/users/me/password", status=204, json={**change, "new_password": new_password})
        assert sign_in(visitor, "member", new_password).json() == created
        assert call(admin, "GET", "/users/me").json()["username"] == "admin"


def test_existing_installation_preserves_its_admin(app):
    with Session(app.state.engine) as db:
        create_user(db, NewUser(username="owner", display_name="Owner", password=PASSWORD), admin=True)
        db.commit()

    with TestClient(app, headers=HEADERS) as visitor:
        owner = sign_in(visitor, "owner").json()
        assert owner["is_admin"] is True
        assert call(visitor, "GET", "/users").json() == [owner]


def test_first_start_validates_configured_admin_password(app, monkeypatch, capsys):
    monkeypatch.setenv("ADMIN_PASSWORD", "!!!!!!!")
    with pytest.raises(RuntimeError, match="ADMIN_PASSWORD"), TestClient(app):
        pass

    initial_password = "!!!!!!!!"
    monkeypatch.setenv("ADMIN_PASSWORD", initial_password)
    with TestClient(app, headers=HEADERS) as visitor:
        assert sign_in(visitor, "admin", initial_password).json()["is_admin"]
        assert capsys.readouterr().out == ""


def test_language_preference_updates_only_the_signed_in_user(app, admin):
    original = user(admin)
    owner = call(admin, "GET", "/users/me").json()
    endpoint = "/users/me/language"
    with TestClient(app, headers=HEADERS) as client:
        call(client, "PATCH", endpoint, status=401, json={"language": "en"})
        sign_in(client, "member")
        call(client, "PATCH", endpoint, status=403, headers={"X-Wealth-Request": ""}, json={"language": "en"})
        call(client, "PATCH", endpoint, status=422, json={"language": "fr"})
        call(client, "PATCH", endpoint, status=422, json={"language": "en", "id": owner["id"]})
        call(client, "PATCH", endpoint, status=422, json={"language": "en", "display_name": "Unexpected"})
        assert call(client, "GET", "/users/me").json() == original
        call(client, "PATCH", endpoint, status=204, json={"language": "en"})
        assert sign_in(client, "member").json() == {**original, "language": "en"}
    assert call(admin, "GET", "/users/me").json() == owner


def test_login_throttles_and_disabling_revokes_sessions(app, admin):
    account_user = user(admin)
    with TestClient(app, headers=HEADERS) as another:
        for _ in range(8):
            call(another, "POST", "/auth/login", status=401, json={"username": "unrecognized", "password": "wrong"})
        response = call(another, "POST", "/auth/login", status=429,
                        json={"username": "unrecognized", "password": "wrong"})
        assert int(response.headers["Retry-After"]) > 0
        sign_in(another, "member")
        call(admin, "PATCH", f"/users/{account_user['id']}/active", params={"active": "false"})
        call(another, "GET", "/users/me", status=401)


def test_ledger_emoji_can_be_created_updated_and_reset(admin):
    fields = {"name": "Family", "icon": "✈️"}
    created = call(admin, "POST", "/ledgers", status=201, json=fields).json()
    path = f"/ledgers/{created['id']}"
    assert created["icon"] == "✈️"
    assert call(admin, "GET", "/ledgers").json()[0]["icon"] == "✈️"

    changed = {**fields, "icon": "👨‍👩‍👧‍👦"}
    assert call(admin, "PUT", path, json=changed).json()["icon"] == changed["icon"]
    assert call(admin, "GET", "/dashboard").json()["ledgers"][0]["icon"] == changed["icon"]
    assert call(admin, "GET", "/analytics", params={"ledger_id": created["id"]}).json()["ledgers"][0]["icon"] == changed["icon"]

    call(admin, "PUT", path, json={**fields, "icon": ""})
    assert call(admin, "GET", path).json()["icon"] == ""
    assert call(admin, "GET", "/dashboard").json()["ledgers"][0]["icon"] == ""


def test_roles_scope_reports_editing_and_export(app, admin):
    private = ledger(admin, "Private")
    shared = ledger(admin)
    secret = account(admin, private, "Private balance")
    savings = account(admin, shared)
    user(admin)
    member(admin, shared, "VIEWER")
    today = date.today()
    call(admin, "POST", "/snapshots/batch", json={"items": [snapshot(secret, 900), snapshot(savings, 250)]})
    with TestClient(app, headers=HEADERS) as another:
        sign_in(another, "member")
        assert [row["id"] for row in call(another, "GET", "/ledgers").json()] == [shared]
        icon_change = {"name": "Family", "icon": "🔒"}
        call(another, "PUT", f"/ledgers/{private}", status=404, json=icon_change)
        call(another, "PUT", f"/ledgers/{shared}", status=403, json=icon_change)
        assert [row["id"] for row in call(another, "GET", "/accounts").json()] == [savings]
        assert call(another, "GET", "/snapshots/draft", params={"day": today}).json() == []
        assert call(another, "GET", "/analytics/balance-sheet", params={"ledger_id": shared}).json()["net_worth"] == "250.00"
        call(another, "GET", f"/accounts/{secret}", status=404)
        call(another, "PUT", f"/accounts/{secret}", status=404, json={"name": "Private balance", "currency": "USD"})
        call(another, "PUT", f"/accounts/{savings}", status=403, json={"name": "Checking", "currency": "USD"})
        call(another, "GET", "/snapshots", status=404, params={"account_id": secret})
        call(another, "GET", "/analytics", status=404, params={"ledger_id": private})
        call(another, "GET", "/exports/json", status=404, params={"ledger_id": private})
        call(another, "POST", "/backups", status=403)
        call(another, "POST", "/snapshots/batch", status=403, json={
            "items": [snapshot(savings, 250, currency="USD")], "confirm_changes": True,
        })
        call(another, "PUT", f"/ledgers/{shared}/preferences", json={"include_in_total": False})
        assert call(another, "GET", "/dashboard").json()["net_worth"] == "0.00"
        result = call(another, "GET", "/dashboard", params=[("ledger_id", shared), ("ledger_id", shared)]).json()
        assert result["net_worth"] == "250.00" and len(result["ledgers"]) == 1
        assert call(admin, "GET", "/dashboard").json()["net_worth"] == "1150.00"
        member(admin, shared, "EDITOR")
        call(another, "PUT", f"/ledgers/{shared}", status=403, json=icon_change)
        assert call(another, "GET", f"/ledgers/{shared}").json()["icon"] == ""
        assert [row["id"] for row in call(another, "GET", "/snapshots/draft", params={"day": today}).json()] == [savings]
        updated = call(another, "PUT", f"/accounts/{savings}", json={"name": "Checking", "currency": "USD"}).json()
        assert (updated["currency"], updated["latest"]["currency"]) == ("USD", "CNY")
        call(another, "POST", "/snapshots/batch", json={
            "items": [snapshot(savings, 270, today - timedelta(days=1), currency="USD")],
        })
        call(another, "PUT", f"/ledgers/{shared}/members/admin", status=403, json={"role": "VIEWER"})
        call(admin, "PUT", f"/ledgers/{shared}/members/admin", status=409, json={"role": "VIEWER"})
        call(admin, "DELETE", f"/ledgers/{shared}/members/member", status=204)
        assert not call(another, "GET", "/exports/json").json()["Accounts"]
        call(another, "GET", f"/accounts/{savings}", status=404)


def test_administrator_assigns_ledger_roles_atomically_at_creation_and_afterward(app, admin):
    shared, managed = ledger(admin, "Shared"), ledger(admin, "Managed")
    balance_account = account(admin, shared)
    first = {"ledger_id": shared, "role": "VIEWER"}
    second = {"ledger_id": managed, "role": "OWNER"}
    candidate = {"username": "staff", "display_name": "Staff", "password": PASSWORD}
    call(admin, "POST", "/users", status=422, json={**candidate, "is_admin": True})
    call(admin, "POST", "/users", status=422, json={**candidate, "ledger_access": [first, first]})
    call(admin, "POST", "/users", status=404, json={**candidate, "ledger_access": [first, {**second, "ledger_id": 9999}]})
    assert [row["username"] for row in call(admin, "GET", "/users").json()] == ["admin"]

    staff = call(admin, "POST", "/users", status=201, json={**candidate, "ledger_access": [first, second]}).json()
    access = f"/users/{staff['id']}/ledger-access"
    assert not staff["is_admin"]
    assert call(admin, "GET", access).json() == {"ledger_access": [first, second]}
    member(admin, managed, "VIEWER", username="admin")
    editor = {**first, "role": "EDITOR"}

    with TestClient(app, headers=HEADERS) as client:
        sign_in(client, "staff")
        call(client, "GET", "/users/ledger-options", status=403)
        call(client, "GET", access, status=403)
        call(client, "PUT", access, status=403, json={"ledger_access": [editor, second]})
        call(client, "PUT", f"/ledgers/{shared}/preferences", json={"include_in_total": False, "is_hidden": True})
        call(client, "POST", "/snapshots", status=403, json=snapshot(balance_account, 10))

        call(admin, "PUT", access, status=422, json={})
        call(admin, "PUT", access, status=409, json={"ledger_access": [editor]})
        assert call(admin, "GET", access).json() == {"ledger_access": [first, second]}
        call(admin, "PUT", access, status=204, json={"ledger_access": [editor, second]})
        kept = call(client, "GET", f"/ledgers/{shared}").json()
        assert kept["role"] == "EDITOR" and kept["is_hidden"] and not kept["include_in_total"]
        call(client, "POST", "/snapshots", status=201, json=snapshot(balance_account, 10))

        call(admin, "PUT", access, status=204, json={"ledger_access": [second]})
        call(client, "GET", "/snapshots", status=404, params={"ledger_id": shared})


def test_administrator_manages_snapshots_across_unjoined_ledgers(app, admin):
    user(admin, "owner")
    day = date.today() - timedelta(days=3)
    tomorrow = day + timedelta(days=1)
    with TestClient(app, headers=HEADERS) as owner:
        sign_in(owner, "owner")
        private, other = ledger(owner, "Private"), ledger(owner, "Other")
        cash, reserve = account(owner, private), account(owner, other)
        first = call(owner, "POST", "/snapshots", status=201, json=snapshot(cash, 100, day)).json()
        member(owner, other, "VIEWER", username="admin")

        assert [row["id"] for row in call(admin, "GET", "/snapshots", params={"ledger_id": private}).json()] == [first["id"]]
        assert {row["id"] for row in call(admin, "GET", "/snapshots/accounts").json() if row["can_write"]} == {cash, reserve}
        assert {row["id"] for row in call(admin, "GET", "/snapshots/draft", params={"day": tomorrow}).json()} == {cash, reserve}
        call(admin, "GET", "/accounts", status=404, params={"ledger_id": private})
        plan = [snapshot(cash, 140, tomorrow), snapshot(reserve, 75, tomorrow)]
        preview = call(admin, "POST", "/snapshots/preview", json={"items": plan}).json()
        assert {row["id"] for row in preview["ledgers"]} == {private, other}
        assert call(admin, "GET", "/snapshots").json() == [first]
        call(admin, "POST", "/snapshots/batch", status=404, json={"items": [*plan, snapshot(9999, 10, tomorrow)]})
        assert call(admin, "GET", "/snapshots").json() == [first]

        created = call(admin, "POST", "/snapshots", status=201, json=plan[0]).json()
        created_path = f"/snapshots/{created['id']}"
        first_path = f"/snapshots/{first['id']}"
        assert call(admin, "GET", first_path).json()["creator_name"] == "owner"
        call(admin, "POST", "/snapshots", status=409, json=plan[0])
        call(admin, "PUT", created_path, status=409, json=snapshot(cash, 40, day))
        assert call(admin, "GET", created_path).json()["balance"] == "140.00"
        modified = call(admin, "PUT", first_path, json={**snapshot(cash, 110, day), "notes": "Verified"}).json()
        assert modified["created_by"] == first["created_by"] and modified["notes"] == "Verified"

        same_day = call(owner, "POST", "/snapshots", status=201, json=snapshot(cash, 150)).json()
        call(owner, "POST", f"/accounts/{cash}/archive", json={"confirm_nonzero": True})
        call(admin, "POST", "/snapshots", status=409, json=snapshot(cash, 10))
        corrected = call(admin, "PUT", f"/snapshots/{same_day['id']}", json=snapshot(cash, 160)).json()
        assert corrected["balance"] == "160.00"
        call(admin, "DELETE", created_path, status=204)
        call(admin, "GET", created_path, status=404)
        report = call(owner, "GET", "/analytics/balance-sheet", params={"ledger_id": private, "day": tomorrow}).json()
        assert report["accounts"][0]["status"] == "CARRIED_FORWARD"
        assert report["net_worth"] == "110.00"
        replacement = call(admin, "POST", "/snapshots", status=201, json=plan[0]).json()
        assert replacement["id"] > created["id"]
        moved = call(admin, "PUT", f"/snapshots/{replacement['id']}", json=snapshot(reserve, -75, tomorrow, currency="JPY")).json()
        assert (moved["account_id"], moved["balance"], moved["currency"]) == (reserve, "-75", "JPY")


def test_single_snapshot_endpoints_check_both_source_and_destination_permissions(app, admin):
    user(admin)
    shared, readonly, private = (ledger(admin, name) for name in ("Shared", "Read-only", "Private"))
    shared_account, readonly_account, private_account = (account(admin, item) for item in (shared, readonly, private))
    source, visible, hidden = (call(admin, "POST", "/snapshots", status=201, json=snapshot(item, 10)).json()
                               for item in (shared_account, readonly_account, private_account))
    member(admin, shared, "EDITOR")
    member(admin, readonly, "VIEWER")

    with TestClient(app, headers=HEADERS) as client:
        sign_in(client, "member")
        accounts = call(client, "GET", "/snapshots/accounts").json()
        assert {row["id"]: row["can_write"] for row in accounts} == {shared_account: True, readonly_account: False}
        source_path, readonly_path, private_path = (f"/snapshots/{row['id']}" for row in (source, visible, hidden))
        call(client, "GET", readonly_path)
        call(client, "GET", private_path, status=404)
        call(client, "PUT", readonly_path, status=403, json=snapshot(shared_account, 20))
        call(client, "PUT", source_path, status=403, json=snapshot(readonly_account, 20))
        call(client, "PUT", source_path, status=404, json=snapshot(private_account, 20))
        call(client, "DELETE", private_path, status=404)
        call(client, "DELETE", readonly_path, status=403)
        call(client, "PUT", source_path, json=snapshot(shared_account, 20))
        call(client, "DELETE", source_path, status=204)


def test_snapshot_history_paginates_whole_visible_dates(app, admin):
    user(admin)
    shared, readonly, private = (ledger(admin, name) for name in ("Shared", "Read-only", "Private"))
    cash, reserve, hidden = (account(admin, item) for item in (shared, readonly, private))
    member(admin, shared, "EDITOR")
    member(admin, readonly, "VIEWER")
    today = date.today()
    recent, older = today - timedelta(days=1), today - timedelta(days=2)
    first, second, third, _, _ = call(admin, "POST", "/snapshots/batch", json={"items": [
        snapshot(cash, 10, recent), snapshot(reserve, -20, recent), snapshot(cash, 0, older),
        snapshot(hidden, 30, today), snapshot(hidden, 45, recent),
    ]}).json()
    params = {"paginate_by_date": True, "limit": 1}
    assert [row["account_id"] for row in call(admin, "GET", "/snapshots", params=params).json()] == [hidden]

    with TestClient(app, headers=HEADERS) as client:
        call(client, "GET", "/snapshots", status=401, params=params)
        sign_in(client, "member")
        assert call(client, "GET", "/snapshots", params=params).json() == [second, first]
        assert call(client, "GET", "/snapshots", params={**params, "offset": 1}).json() == [third]
        assert call(client, "GET", "/snapshots", params={**params, "offset": 2}).json() == []
        assert call(client, "GET", "/snapshots", params={**params, "ledger_id": shared}).json() == [first]
        assert call(client, "GET", "/snapshots", params={**params, "account_id": reserve}).json() == [second]
        assert call(client, "GET", "/snapshots", params={**params, "end": older}).json() == [third]
        assert call(client, "GET", "/snapshots", params={"limit": 1, "offset": 1}).json() == [first]
        call(client, "GET", "/snapshots", status=404, params={**params, "ledger_id": private})


def test_snapshot_batch_rollback_history_preview_and_archive(admin):
    current, prev = date.today(), date.today() - timedelta(days=3)
    book = ledger(admin)
    cash = account(admin, book)
    debt = account(admin, book, "Debt")
    call(admin, "POST", "/snapshots/batch", status=404,
         json={"items": [snapshot(cash, "-12.05"), snapshot(9999, 42)]})
    assert not call(admin, "GET", "/snapshots").json()
    first_preview = call(admin, "POST", "/snapshots/preview",
                         json={"items": [snapshot(debt, "-20", prev)]}).json()
    assert first_preview["changes"] == [{"id": debt, "change": "-20.00"}]
    assert first_preview["ledgers"][0]["net_worth"] == "-20.00"
    assert first_preview["ledgers"][0]["complete"]
    assert not call(admin, "GET", "/snapshots").json()
    call(admin, "POST", "/snapshots/batch",
         json={"items": [snapshot(cash, "100.05", prev), snapshot(debt, "-20.00", prev)]})
    planned = call(admin, "POST", "/snapshots/preview",
                   json={"items": [snapshot(cash, "120.20")]}).json()
    assert planned["changes"][0]["change"] == "20.15"
    assert planned["ledgers"][0]["net_worth"] == "100.20"
    assert call(admin, "GET", "/dashboard").json()["net_worth"] == "80.05"
    call(admin, "POST", "/snapshots/batch", json={"items": [snapshot(cash, "120.20")]})
    call(admin, "POST", "/snapshots/batch", status=409, json={"items": [snapshot(cash, "125.20")]})
    call(admin, "POST", "/snapshots/batch", json={"items": [snapshot(cash, "125.20")], "confirm_changes": True})
    edited = call(admin, "PUT", f"/accounts/{cash}", json={"name": "Checking", "type": "Bank"}).json()
    assert edited["type"] == "Bank" and "balance_type" not in edited
    call(admin, "PUT", f"/accounts/{cash}", status=422, json={"name": "Checking", "currency": "XXX"})
    call(admin, "POST", f"/accounts/{cash}/archive", status=409, json={})
    call(admin, "POST", f"/accounts/{cash}/archive", json={"confirm_nonzero": True})
    assert call(admin, "GET", "/dashboard", params={"day": prev}).json()["net_worth"] == "80.05"
    assert call(admin, "GET", "/dashboard", params={"day": current}).json()["net_worth"] == "-20.00"
    history = call(admin, "GET", "/analytics", params={"start": prev, "day": current, "granularity": "day",
                                                      "include_allocation_history": True}).json()
    assert {"id": cash, "name": "Checking"} in history["allocation_accounts"]
    assert all(row["id"] != cash for row in history["accounts"])
    missing = call(admin, "GET", "/dashboard", params={"day": prev - timedelta(days=1)}).json()
    assert missing["complete"] and not missing["issues"]
    assert missing["net_worth"] == missing["assets"] == missing["liabilities"] == "0.00"
    assert [(row["status"], row["currency"], row["snapshot_date"], row["original"], row["converted"])
            for row in missing["accounts"]] == [("MISSING", None, None, "0", "0.00")] * 2

    empty_book = ledger(admin, "Empty ledger")
    empty_account = account(admin, empty_book)
    assert call(admin, "POST", f"/accounts/{empty_account}/archive", json={}).json()["is_archived"]
    account(admin, empty_book, "No balance yet")
    assert call(admin, "POST", f"/ledgers/{empty_book}/archive", json={}).json()["is_archived"]


def test_delete_archived_account_checks_permissions_and_keeps_financial_records(app, admin):
    user(admin)
    book = ledger(admin)
    reserve, cash = account(admin, book, "Reserve"), account(admin, book)
    path = f"/accounts/{cash}"
    day = date.today() - timedelta(days=3)
    saved = call(admin, "POST", "/snapshots/batch", json={"items": [
        snapshot(cash, 50, day), snapshot(reserve, 25, day),
    ]}).json()
    record = {"ledger_id": book, "record_date": str(day), "granularity": "TRANSACTION",
              "currency": "CNY", "amount": "10", "record_type": "EXPENSE"}
    linked = call(admin, "POST", "/financial-records", status=201, json={**record, "account_id": cash}).json()
    kept = call(admin, "POST", "/financial-records", status=201, json={**record, "account_id": reserve}).json()
    call(admin, "POST", path + "/archive", json={"confirm_nonzero": True})

    with TestClient(app, headers=HEADERS) as client:
        call(client, "DELETE", path, status=401)
        sign_in(client, "member")
        call(client, "DELETE", path, status=404)
        member(admin, book, "VIEWER")
        call(client, "DELETE", path, status=403)
        assert call(admin, "GET", path).json()["is_archived"]
        member(admin, book, "EDITOR")
        call(client, "DELETE", path, status=204)

    call(admin, "GET", path, status=404)
    call(admin, "GET", f"/snapshots/{saved[0]['id']}", status=404)
    assert call(admin, "GET", "/snapshots", params={"ledger_id": book}).json() == saved[1:]
    report = call(admin, "GET", "/analytics/balance-sheet", params={"ledger_id": book, "day": day}).json()
    assert report["net_worth"] == "25.00"
    records = call(admin, "GET", "/financial-records", params={"ledger_id": book}).json()
    assert {row["id"]: (row["account_id"], row["amount"]) for row in records} == {
        linked["id"]: (None, "10.00"), kept["id"]: (reserve, "10.00"),
    }
    assert account(admin, book, "Replacement") > cash
    call(admin, "DELETE", path, status=404)


def test_delete_archived_ledger_removes_only_its_data(app, admin):
    user(admin, "owner")
    day = date.today() - timedelta(days=3)
    with TestClient(app, headers=HEADERS) as owner:
        sign_in(owner, "owner")
        other, book = ledger(owner, "Other"), ledger(owner)
        path = f"/ledgers/{book}"
        reserve, cash = account(owner, other), account(owner, book)
        saved = call(owner, "POST", "/snapshots/batch", json={"items": [
            snapshot(cash, 50, day), snapshot(reserve, 25, day),
        ]}).json()
        record = {"record_date": str(day), "currency": "CNY", "amount": "10", "record_type": "EXPENSE"}
        for ledger_id, account_id in [(book, cash), (other, reserve)]:
            call(owner, "POST", "/financial-records", status=201,
                 json={**record, "ledger_id": ledger_id, "account_id": account_id, "granularity": "TRANSACTION"})
        voided = call(owner, "POST", "/financial-records", status=201, json={**record, "ledger_id": book}).json()
        call(owner, "DELETE", f"/financial-records/{voided['id']}", status=204)
        call(owner, "POST", path + "/archive", json={"confirm_nonzero": True})

        call(admin, "DELETE", path, status=404)
        member(owner, book, "EDITOR", username="admin")
        call(admin, "DELETE", path, status=403)
        assert call(owner, "GET", path).json()["account_count"] == 1
        call(owner, "DELETE", path, status=204)

        call(owner, "GET", path, status=404)
        call(owner, "GET", f"/accounts/{cash}", status=404)
        call(admin, "GET", f"/snapshots/{saved[0]['id']}", status=404)
        assert call(owner, "GET", "/snapshots").json() == saved[1:]
        assert [row["ledger_id"] for row in call(owner, "GET", "/financial-records").json()] == [other]
        assert call(admin, "GET", "/ledgers", params={"include_archived": True}).json() == []
        assert ledger(owner, "Replacement") > book
        call(owner, "DELETE", path, status=404)


def test_ledger_delete_rolls_back_if_parent_delete_fails(app):
    with TestClient(app, headers=HEADERS) as client:
        sign_in(client, "admin")
        book = ledger(client)
        path = f"/ledgers/{book}"
        cash = account(client, book)
        saved = call(client, "POST", "/snapshots", status=201, json=snapshot(cash, 50)).json()
        record = call(client, "POST", "/financial-records", status=201, json={
            "ledger_id": book, "account_id": cash, "record_date": str(date.today()), "granularity": "TRANSACTION",
            "currency": "CNY", "amount": "10", "record_type": "EXPENSE",
        }).json()
        with app.state.engine.begin() as connection:
            guard = Table("test_ledger_delete_guard", MetaData(),
                          Column("ledger_id", ForeignKey(Ledger.__table__.c.id), primary_key=True),
                          mysql_engine="InnoDB")
            guard.create(connection)
            connection.execute(guard.insert().values(ledger_id=book))

        call(client, "DELETE", path, status=409)
        assert call(client, "GET", path).json()["member_count"] == 1
        assert call(client, "GET", f"/accounts/{cash}").json()["latest"] == saved
        assert call(client, "GET", "/financial-records").json() == [record]


def test_snapshot_sign_changes_update_reports_and_allocations(admin):
    day = date.today()
    prev = day - timedelta(days=1)
    book = ledger(admin)
    card = account(admin, book, "Card", is_investable=True)
    zero = account(admin, book, "Empty")
    call(admin, "POST", "/snapshots/batch", json={"items": [
        snapshot(card, "25.00", prev), snapshot(zero, "0", prev, currency="JPY"),
    ]})
    planned = call(admin, "POST", "/snapshots/preview", json={"items": [snapshot(card, "-50.00", day)]}).json()
    assert planned["changes"] == [{"id": card, "change": "-75.00"}]
    assert planned["ledgers"][0]["net_worth"] == "-50.00"
    assert call(admin, "GET", f"/accounts/{card}").json()["latest"]["balance"] == "25.00"
    call(admin, "POST", "/snapshots/batch", json={"items": [snapshot(card, "-50.00", day)]})
    report = call(admin, "GET", "/dashboard", params={"day": day}).json()
    assert (report["assets"], report["liabilities"], report["net_worth"]) == ("0.00", "50.00", "-50.00")
    assert report["complete"] and report["investable_assets"] == "0.00"
    assert report["allocations"]["account"] == []
    positions = {row["id"]: row for row in report["accounts"]}
    assert positions[card]["original"] == positions[card]["converted"] == "-50.00"
    assert positions[zero]["original"] == "0" and positions[zero]["status"] == "CARRIED_FORWARD"
    historical = call(admin, "GET", "/dashboard", params={"day": prev}).json()
    assert historical["assets"] == historical["investable_assets"] == "25.00"
    assert historical["allocations"]["account"] == [{"name": "Card", "amount": "25.00"}]


def test_monthly_history_uses_zero_when_an_account_has_no_prior_snapshot(admin):
    day = date.today()
    prior_month = day.replace(day=1) - timedelta(days=1)
    no_snapshots = prior_month.replace(day=1) - timedelta(days=1)
    book = ledger(admin)
    cash = account(admin, book)
    card = account(admin, book, "Card")
    new_account = account(admin, book, "New account")
    empty_account = account(admin, book, "No snapshots", is_investable=True)
    call(admin, "POST", "/snapshots/batch", json={"items": [
        snapshot(cash, "125.50", prior_month), snapshot(card, "-25.50", prior_month),
        snapshot(new_account, "0", day),
    ]})
    report = call(admin, "GET", "/dashboard", params={"start": no_snapshots.replace(day=1), "day": day}).json()
    empty, historical, current = report["history"]
    assert empty["complete"] and empty["valued_account_count"] == empty["account_count"] == 4
    assert empty["net_worth"] == "0.00"
    assert historical["date"] == prior_month.isoformat()
    assert historical["complete"] and historical["valued_account_count"] == historical["account_count"] == 4
    assert (historical["assets"], historical["liabilities"], historical["net_worth"]) == (
        "125.50", "25.50", "100.00",
    )
    assert historical["ledgers"][0]["net_worth"] == "100.00"
    assert historical["ledgers"][0]["valued_account_count"] == 4
    assert current["complete"] and current["valued_account_count"] == 4
    assert current["net_worth"] == report["net_worth"] == "100.00"
    assert report["investable_assets"] == "0.00" and not report["issues"]
    positions = {row["id"]: row for row in report["accounts"]}
    assert positions[cash]["status"] == "CARRIED_FORWARD"
    assert positions[new_account]["status"] == "UPDATED" and positions[new_account]["converted"] == "0.00"
    assert positions[empty_account]["status"] == "MISSING" and positions[empty_account]["converted"] == "0.00"
    assert call(admin, "GET", f"/accounts/{empty_account}").json()["latest"] is None
    assert call(admin, "GET", "/snapshots", params={"account_id": empty_account}).json() == []


def test_analytics_switches_currency_for_every_month(admin):
    book = ledger(admin)
    cash = account(admin, book)
    card = account(admin, book, "Card")
    dec, jan, feb, end = date(2024, 12, 31), date(2025, 1, 31), date(2025, 2, 28), date(2025, 3, 15)
    call(admin, "POST", "/snapshots/batch", json={"items": [
        snapshot(cash, "840", dec), snapshot(card, "-84", dec), snapshot(cash, "960", feb),
    ]})
    latest = quote(admin, "USD", "CNY", "8", feb)
    quote(admin, "CNY", "USD", "0.1", end + timedelta(days=1))

    params = {"start": "2024-12-01", "day": end, "ledger_id": book}
    original = call(admin, "GET", "/analytics", params={**params, "currency": "CNY"}).json()
    assert [point["net_worth"] for point in original["history"]] == ["756.00", "756.00", "876.00", "876.00"]

    recent_only = call(admin, "GET", "/analytics", params={**params, "currency": "USD"}).json()
    assert [point["net_worth"] for point in recent_only["history"]] == ["94.50", "94.50", "109.50", "109.50"]
    assert [point["estimated"] for point in recent_only["history"]] == [True, True, False, False]

    quote(admin, "USD", "CNY", "7", jan - timedelta(days=1))
    result = call(admin, "GET", "/analytics", params={**params, "currency": "USD"}).json()
    assert result["currency"] == "USD"
    expected = [
        (dec, ("105.00", "10.50", "94.50"), True),
        (jan, ("120.00", "12.00", "108.00"), False),
        (feb, ("120.00", "10.50", "109.50"), False),
        (end, ("120.00", "10.50", "109.50"), False),
    ]
    for point, (day, amounts, estimated) in zip(result["history"], expected, strict=True):
        assert point["date"] == day.isoformat()
        for totals in (point, point["ledgers"][0]):
            assert (totals["assets"], totals["liabilities"], totals["net_worth"]) == amounts
            assert totals["complete"] and totals["valued_account_count"] == totals["account_count"] == 2
            assert totals["estimated"] is estimated
    assert result["net_worth"] == "109.50"
    assert result["accounts"][0]["rate_path"][0]["id"] == latest["id"]

    missing = call(admin, "GET", "/analytics", params={**params, "currency": "NPR"}).json()
    assert all(point["net_worth"] is None and not point["complete"] and not point["estimated"]
               for point in missing["history"])


def test_report_granularity_uses_period_end_balances_and_respects_access(app, admin):
    shared = ledger(admin)
    private = ledger(admin, "Private")
    savings = account(admin, shared, currency="USD")
    other = account(admin, private)
    start, end = date(2025, 2, 27), date(2025, 3, 4)
    call(admin, "POST", "/snapshots/batch", json={"items": [
        snapshot(savings, 100, start, currency="USD"),
        snapshot(savings, 125, date(2025, 3, 3), currency="USD"),
        snapshot(other, 100000, start),
    ]})
    quote(admin, "USD", "CNY", "7", start)
    quote(admin, "CNY", "USD", "0.125", date(2025, 2, 28))
    quote(admin, "USD", "CNY", "9", date(2025, 3, 3))
    user(admin)
    member(admin, shared, "VIEWER")
    params = {"start": start, "day": end}

    with TestClient(app, headers=HEADERS) as viewer:
        sign_in(viewer, "member")
        daily = call(viewer, "GET", "/dashboard", params={**params, "granularity": "day"}).json()
        assert daily["history_granularity"] == "day"
        assert [point["date"] for point in daily["history"]] == [
            (start + timedelta(days=offset)).isoformat() for offset in range(6)
        ]
        assert [point["net_worth"] for point in daily["history"]] == [
            "700.00", "800.00", "800.00", "800.00", "1125.00", "1125.00",
        ]
        assert all(point["account_count"] == 1 and not point["estimated"] for point in daily["history"])
        weekly = call(viewer, "GET", "/analytics", params={
            **params, "granularity": "week", "include_allocation_history": True,
        }).json()
        assert weekly["history_granularity"] == "week"
        assert [(point["date"], point["net_worth"]) for point in weekly["history"]] == [
            ("2025-03-02", "800.00"), ("2025-03-04", "1125.00"),
        ]
        assert weekly["history"][0]["allocations"]["ledger"] == [
            {"name": "Family", "amount": "800.00", "share": "1.000000000000"},
        ]
        monthly = call(viewer, "GET", "/dashboard", params=params).json()
        assert monthly["history_granularity"] == "month"
        assert [point["date"] for point in monthly["history"]] == ["2025-02-28", "2025-03-04"]
        call(viewer, "GET", "/analytics", params={**params, "granularity": "week", "ledger_id": private}, status=404)
        call(viewer, "GET", "/dashboard", params={**params, "granularity": "hour"}, status=422)


def test_yearly_history_uses_calendar_years_and_clips_the_selected_range(admin):
    book = ledger(admin)
    savings = account(admin, book)
    call(admin, "POST", "/snapshots/batch", json={"items": [
        snapshot(savings, 100, date(2023, 11, 4)),
        snapshot(savings, 150, date(2023, 12, 31)),
        snapshot(savings, 250, date(2024, 7, 10)),
        snapshot(savings, 260, date(2024, 12, 31)),
        snapshot(savings, 310, date(2025, 1, 4)),
        snapshot(savings, 999, date(2025, 1, 16)),
    ]})
    for day, granularity, category, amount in [
        ("2023-11-04", "TRANSACTION", "", "500"),
        ("2023-12-01", "MONTHLY", "Salary", "10"),
        ("2024-01-02", "TRANSACTION", "Gift", "20"),
        ("2024-12-15", "TRANSACTION", "Salary", "35"),
        ("2024-12-01", "MONTHLY", "Salary", "40"),
        ("2025-01-12", "TRANSACTION", "Gift", "55"),
    ]:
        call(admin, "POST", "/financial-records", status=201, json={
            "ledger_id": book, "record_date": day, "currency": "CNY", "amount": amount,
            "granularity": granularity, "record_type": "INCOME", "category": category,
        })
    report = call(admin, "GET", "/analytics", params={
        "start": "2023-11-05", "day": "2025-01-15", "granularity": "year", "include_allocation_history": True,
    }).json()
    assert report["history_granularity"] == "year"
    assert [(point["date"], point["net_worth"], point["recorded_income"]) for point in report["history"]] == [
        ("2023-12-31", "150.00", "10.00"), ("2024-12-31", "260.00", "60.00"), ("2025-01-15", "310.00", "55.00"),
    ]
    assert report["history"][1]["allocations"]["ledger"] == [
        {"name": "Family", "amount": "260.00", "share": "1.000000000000"},
    ]


def test_cash_flow_granularity_counts_monthly_summaries_once(admin):
    book = ledger(admin)
    for day, granularity, kind, category, amount in [
        ("2025-02-05", "TRANSACTION", "INCOME", "Gift", "10"),
        ("2025-02-26", "TRANSACTION", "INCOME", "Salary", "50"),
        ("2025-02-01", "MONTHLY", "INCOME", "Salary", "100"),
        ("2025-02-27", "TRANSACTION", "EXPENSE", "", "20"),
        ("2025-03-01", "TRANSACTION", "EXPENSE", "", "5"),
        ("2025-03-03", "TRANSACTION", "INCOME", "Gift", "11"),
    ]:
        call(admin, "POST", "/financial-records", status=201, json={
            "ledger_id": book, "record_date": day, "currency": "CNY", "amount": amount,
            "granularity": granularity, "record_type": kind, "category": category,
        })
    params = {"start": "2025-02-01", "day": "2025-03-05"}

    def activity(granularity, **overrides):
        result = call(admin, "GET", "/analytics", params={**params, **overrides, "granularity": granularity}).json()
        return {point["date"]: (point["recorded_income"], point["recorded_expense"])
                for point in result["history"] if point["recorded_income"] is not None or point["recorded_expense"] is not None}

    assert activity("day") == {
        "2025-02-05": ("10.00", None), "2025-02-27": (None, "20.00"),
        "2025-02-28": ("100.00", None), "2025-03-01": (None, "5.00"), "2025-03-03": ("11.00", None),
    }
    assert activity("week") == {
        "2025-02-09": ("10.00", None), "2025-03-02": ("100.00", "25.00"), "2025-03-05": ("11.00", None),
    }
    assert activity("month") == {"2025-02-28": ("110.00", "20.00"), "2025-03-05": ("11.00", "5.00")}
    assert activity("week", start="2025-02-22") == {
        "2025-03-02": ("50.00", "25.00"), "2025-03-05": ("11.00", None),
    }


def test_allocation_history_uses_complete_positive_assets_and_respects_access(app, admin):
    shared = ledger(admin)
    private = ledger(admin, "Private")
    savings = account(admin, shared, type="Deposits")
    fund = account(admin, shared, "Fund", type="Investments")
    card = account(admin, shared, "Credit card", type="Credit")
    other = account(admin, private, "Other", type="Private assets")
    feb, mar, apr = date(2025, 2, 28), date(2025, 3, 31), date(2025, 4, 12)
    call(admin, "POST", "/snapshots/batch", json={"items": [
        snapshot(savings, 100, feb), snapshot(card, -50, feb), snapshot(other, 300, feb),
        snapshot(fund, 300, mar), snapshot(fund, 300, apr, currency="USD"),
    ]})
    user(admin)
    member(admin, shared, "VIEWER")

    params = {"day": apr, "start": "2025-01-01", "include_allocation_history": True}
    with TestClient(app, headers=HEADERS) as viewer:
        sign_in(viewer, "member")
        history = call(viewer, "GET", "/analytics", params=params).json()["history"]
        assert [point["allocations"]["account_type"] for point in history] == [
            [],
            [{"name": "Deposits", "amount": "100.00", "share": "1.000000000000"}],
            [{"name": "Deposits", "amount": "100.00", "share": "0.250000000000"},
             {"name": "Investments", "amount": "300.00", "share": "0.750000000000"}],
            [{"name": "Deposits", "amount": "100.00", "share": None},
             {"name": "Investments", "amount": None, "share": None}],
        ]
        assert history[2]["allocations"]["ledger"] == [
            {"name": "Family", "amount": "400.00", "share": "1.000000000000"},
        ]
        filtered = call(viewer, "GET", "/analytics", params={**params, "account_type": "Deposits"}).json()
        assert filtered["history"][-1]["allocations"]["account_type"] == [
            {"name": "Deposits", "amount": "100.00", "share": "1.000000000000"},
        ]
        call(viewer, "GET", "/analytics", params={**params, "ledger_id": private}, status=404)
        lightweight = call(viewer, "GET", "/dashboard", params={"day": apr}).json()
        assert "allocations" not in lightweight["history"][-1]


def test_account_currency_is_configurable_before_any_snapshot(admin):
    book = call(admin, "POST", "/ledgers", status=201, json={"name": "Travel", "base_currency": "EUR"}).json()["id"]
    cash = account(admin, book)
    other = account(admin, book, "Savings", currency=" usd ")
    call(admin, "POST", "/accounts", status=422, json={"ledger_id": book, "name": "Invalid", "currency": "XXX"})
    rows = call(admin, "GET", "/accounts").json()
    assert [(row["id"], row["currency"], row["latest"]) for row in rows] == [(cash, "EUR", None), (other, "USD", None)]
    updated = call(admin, "PUT", f"/accounts/{other}", json={"name": "Savings", "currency": "JPY"}).json()
    assert updated["currency"] == "JPY"
    renamed = call(admin, "PUT", f"/accounts/{other}", json={"name": "New name"}).json()
    assert renamed["currency"] == "JPY"
    for endpoint, params in [("/snapshots/accounts", {}), ("/snapshots/draft", {"day": date.today()})]:
        assert {row["id"]: row["currency"] for row in call(admin, "GET", endpoint, params=params).json()} == {
            cash: "EUR", other: "JPY",
        }


def test_snapshot_currency_changes_and_historical_valuation(admin):
    day = date.today() - timedelta(days=1)
    prev = day - timedelta(days=1)
    book = ledger(admin)
    cash = account(admin, book, currency="USD")
    currencies = call(admin, "GET", "/currencies").json()
    assert currencies == sorted(set(currencies))
    assert {"CNY", "USD", "JPY", "HKD", "EUR"} <= set(currencies)
    assert "XXX" not in currencies
    names = call(admin, "GET", "/currencies/names").json()
    assert list(names) == currencies
    for code, translations in names.items():
        assert set(translations) == {"en", "zh-CN"}
        assert all(name and name != code for name in translations.values())
    if "XAD" in names:
        assert names["XAD"]["en"] == "Arab Accounting Dinar"
    first = snapshot(cash, "10.00", prev, currency="usd")
    call(admin, "POST", "/snapshots/batch", status=422,
         json={"items": [{key: value for key, value in first.items() if key != "currency"}]})
    call(admin, "POST", "/snapshots/batch", status=422, json={"items": [{**first, "currency": "XXX"}]})
    assert call(admin, "POST", "/snapshots/batch", json={"items": [first]}).json()[0]["currency"] == "USD"
    quote(admin, "USD", "CNY", "7", prev)
    quote(admin, "USD", "CNY", "7", day)
    quote(admin, "JPY", "CNY", "0.05", day)
    updated = call(admin, "PUT", f"/accounts/{cash}", json={"name": "Checking", "currency": "JPY"}).json()
    assert updated["currency"] == "JPY" and updated["latest"]["currency"] == "USD"
    draft = call(admin, "GET", "/snapshots/draft", params={"day": day}).json()[0]
    assert draft["currency"] == "JPY" and draft["previous"]["currency"] == "USD"
    assert draft["current"] is None
    saved_draft = call(admin, "GET", "/snapshots/draft", params={"day": prev}).json()[0]
    assert saved_draft["currency"] == "JPY" and saved_draft["current"]["currency"] == "USD"

    second = snapshot(cash, "800", day, currency="JPY")
    planned = call(admin, "POST", "/snapshots/preview", json={"items": [second]}).json()
    assert planned["changes"] == [{"id": cash, "change": None}]
    assert planned["ledgers"][0]["net_worth"] == "40.00"
    assert call(admin, "GET", "/accounts").json()[0]["latest"]["currency"] == "USD"
    call(admin, "POST", "/snapshots/batch", json={"items": [second]})
    old = call(admin, "GET", "/dashboard", params={"day": prev}).json()
    latest = call(admin, "GET", "/dashboard").json()
    assert old["net_worth"] == "70.00" and old["accounts"][0]["currency"] == "USD"
    assert latest["net_worth"] == "40.00" and latest["accounts"][0]["currency"] == "JPY"
    assert latest["accounts"][0]["status"] == "CARRIED_FORWARD"
    assert latest["allocations"]["currency"] == [{"name": "JPY", "amount": "40.00"}]

    same_amount = {**first, "currency": "CNY"}
    call(admin, "POST", "/snapshots/batch", status=409, json={"items": [same_amount]})
    call(admin, "POST", "/snapshots/batch", status=422, json={"confirm_changes": True, "items": [
        same_amount, {**second, "balance": "800.10"},
    ]})
    assert call(admin, "GET", "/dashboard", params={"day": prev}).json()["net_worth"] == "70.00"
    call(admin, "POST", "/snapshots/batch", json={"items": [same_amount], "confirm_changes": True})
    assert call(admin, "GET", "/dashboard", params={"day": prev}).json()["net_worth"] == "10.00"
    assert call(admin, "GET", "/dashboard").json()["net_worth"] == "40.00"

    record = {"ledger_id": book, "account_id": cash, "record_type": "EXPENSE", "granularity": "TRANSACTION",
              "record_date": day.isoformat(), "amount": "5.50", "currency": "USD"}
    assert call(admin, "POST", "/financial-records", status=201, json=record).json()["currency"] == "USD"
    other = ledger(admin, "Other")
    call(admin, "POST", "/financial-records", status=422, json={**record, "ledger_id": other})


def test_fx_direct_inverse_cross_precision_and_provenance(admin):
    book = ledger(admin)
    foreign = account(admin, book, "USD", is_investable=True)
    debt = account(admin, book, "JPY")
    prev = date.today() - timedelta(days=1)
    call(admin, "POST", "/snapshots/batch", status=422, json={"items": [snapshot(debt, "-1.5", prev, currency="JPY")]})
    call(admin, "POST", "/snapshots/batch", json={"items": [
        snapshot(foreign, "10.05", prev, currency="USD"), snapshot(debt, "-100", prev, currency="JPY"),
    ]})
    quote(admin, "CNY", "JPY", "20", prev)
    incomplete = call(admin, "GET", "/dashboard", params={"day": prev}).json()
    assert incomplete["assets"] is None and incomplete["liabilities"] == "5.00"
    assert incomplete["net_worth"] is None
    assert incomplete["history"][-1]["valued_account_count"] == 1
    assert incomplete["history"][-1]["known_net_worth"] == "-5.00"
    first = quote(admin, "USD", "EUR", "0.8", prev)
    quote(admin, "EUR", "CNY", "9.00", prev)
    today = call(admin, "GET", "/dashboard").json()
    assert today["net_worth"] == "67.36"
    assert today["investable_assets"] == "72.36"
    assert today["accounts"][0]["status"] == "CARRIED_FORWARD"
    assert [item["id"] for item in today["accounts"][0]["rate_path"]][0] == first["id"]
    assert today["accounts"][1]["rate_path"][0]["inverse"]
    assert today["accounts"][1]["converted"] == "-5.00"
    assert call(admin, "GET", "/dashboard", params={"currency": "USD"}).json()["accounts"][0]["original"] == "10.05"
    older = call(admin, "GET", "/dashboard", params={"day": prev - timedelta(days=1)}).json()
    assert older["net_worth"] == "0.00" and older["complete"]
    call(admin, "GET", "/dashboard", params={"currency": "NPR"})
    assert call(admin, "GET", "/dashboard", params={"currency": "NPR"}).json()["issues"][0]["issue"] == "MISSING_RATE"
    quote(admin, "USD", "EUR", "0.9", prev, correct_id=first["id"], confirm_history_change=True)
    rows = call(admin, "GET", "/exchange-rates", params={"day": prev}).json()
    assert any(row["id"] == first["id"] and not row["is_current"] for row in rows)
    assert call(admin, "GET", "/dashboard").json()["net_worth"] == "76.40"


def test_monthly_summary_excludes_only_contained_records(admin):
    book = ledger(admin)
    other = ledger(admin, "Other")
    period_end = date.today().replace(day=1) - timedelta(days=1)
    period_start = period_end.replace(day=1)
    common = {"currency": "CNY", "record_date": str(period_start), "ledger_id": book}
    for kind, mode, category, amount, overrides in [
        ("INCOME", "TRANSACTION", "Salary", "50", {}),
        ("INCOME", "MONTHLY", "Salary", "100", {}),
        ("INCOME", "TRANSACTION", "Gift", "10", {}),
        ("EXPENSE", "TRANSACTION", "", "20", {}),
        ("TRANSFER_IN", "TRANSACTION", "", "9", {"ledger_id": other}),
        ("TRANSFER_OUT", "TRANSACTION", "", "9", {}),
    ]:
        call(admin, "POST", "/financial-records", status=201,
             json={**common, "record_type": kind, "category": category, "amount": amount,
                   "granularity": mode, **overrides})
    result = call(admin, "GET", "/dashboard", params={"day": period_end}).json()
    assert result["recorded_income"] == "110.00"
    assert result["recorded_expense"] == "20.00"
    assert result["net_transfer"] == "0.00"
    assert result["estimated_expense"] is None
    assert result["savings_rate"] == "0.8182"
    assert result["recorded_savings"] == "90.00"
    assert not call(admin, "GET", "/snapshots").json()


def test_xlsx_import_preview_error_rollback_idempotence_and_export(admin):
    call(admin, "PATCH", "/users/me/language", status=204, json={"language": "zh-CN"})
    day = date.today()
    content = {
        "Ledgers": [{"ledger_key": "l", "name": "=Literal Ledger", "icon": "🏦"}],
        "Accounts": [{"ledger_key": "l", "account_key": "a", "name": "Cash", "currency": "USD"}],
        "Account Snapshots": [
            {"account_key": "a", "snapshot_date": day, "balance": "120.05", "currency": "USD",
             "notes": "Checked\nReconciled"},
            {"account_key": "a", "snapshot_date": day - timedelta(days=1), "balance": "135", "currency": "JPY"},
        ],
    }

    def upload(data, preview):
        return call(admin, "POST", "/imports", data={"preview": preview},
                    files={"file": ("records.xlsx", xlsx_bytes(data))}).json()

    assert not upload(content, "true")["saved"]
    assert not call(admin, "GET", "/ledgers").json()
    invalid = {**content, "Account Snapshots": [
        {"account_key": "a", "snapshot_date": day, "balance": "120.005", "currency": "USD"},
    ]}
    issues = upload(invalid, "false")
    assert issues["errors"] and not call(admin, "GET", "/ledgers").json()
    assert upload(content, "false")["saved"]
    assert upload(content, "false")["counts"]["Account Snapshots"]["existing"] == 2
    snapshots = call(admin, "GET", "/snapshots").json()
    assert [(row["currency"], row["balance"]) for row in snapshots] == [("USD", "120.05"), ("JPY", "135")]
    assert snapshots[0]["notes"] == "Checked\nReconciled"
    result = call(admin, "GET", "/exports/xlsx")
    workbook = load_workbook(BytesIO(result.content), data_only=False)
    literal = workbook["Ledgers"]["B2"]
    assert literal.value == "=Literal Ledger" and literal.data_type == "s"
    assert dict(zip(*workbook["Ledgers"].values))["图标"] == "🏦"
    assert len(workbook.sheetnames) == 10
    assert dict(zip(*workbook["Accounts"].values))["币种"] == "USD"
    snapshot_rows = list(workbook["Account Snapshots"].values)
    assert snapshot_rows == [
        ("时间", "Cash"),
        (datetime.fromordinal(day.toordinal() - 1), "135 JPY"),
        (datetime.fromordinal(day.toordinal()), "120.05\nChecked\nReconciled"),
    ]
    template_bytes = call(admin, "GET", "/imports/template").content
    template = load_workbook(BytesIO(template_bytes))
    assert template.sheetnames == workbook.sheetnames[:5] + ["Metadata", "FinancialAnalysisTemplates"]
    assert list(template["Account Snapshots"].values) == [("时间",)]
    reimport = call(admin, "POST", "/imports", files={"file": ("export.xlsx", result.content)}).json()
    assert not reimport["errors"] and reimport["counts"]["Account Snapshots"]["existing"] == 2
    export = call(admin, "GET", "/exports/json").json()
    assert export["Ledgers"][0]["icon"] == "🏦"
    assert export["Accounts"][0]["currency"] == "USD"
    assert [row["currency"] for row in export["Account Snapshots"]] == ["JPY", "USD"]


def test_import_legacy_workbook_uses_account_currency(admin):
    book = Workbook()
    book.remove(book.active)
    day = date.today()
    for name, rows in {
        "Ledgers": [("ledger_key", "name"), ("l", "Legacy")],
        "Accounts": [("account_key", "ledger_key", "name", "currency", "balance_type"),
                     ("a", "l", "Credit card", "JPY", "LIABILITY")],
        "Account Snapshots": [("date", "account_key", "balance"), (day, "a", "120")],
    }.items():
        sheet = book.create_sheet(name)
        for row in rows:
            sheet.append(row)
    content = BytesIO()
    book.save(content)
    imported = call(admin, "POST", "/imports", data={"preview": "false", "mapping": '{"Account Snapshots":{"snapshot_date":"date"}}'},
                    files={"file": ("legacy.xlsx", content.getvalue())}).json()
    assert imported["saved"], imported["errors"]
    assert call(admin, "GET", "/accounts").json()[0]["currency"] == "JPY"
    saved = call(admin, "GET", "/snapshots").json()[0]
    assert saved["currency"] == "JPY" and saved["balance"] == "-120"


def test_csv_rate_field_mapping(admin):
    payload = b"Date,From,To,Price,Provider\n2025-01-31,USD,CNY,7.125,Test\n"
    response = call(admin, "POST", "/imports",
                    files={"file": ("rates.csv", payload)},
                    data={"preview": "false", "mapping": '{"Exchange Rates":{"base_currency":"From","quote_currency":"To","rate":"Price","rate_date":"Date","source":"Provider"}}'})
    assert response.json()["saved"]
    assert call(admin, "GET", "/exchange-rates").json()[0]["rate"] == "7.125"


def test_csv_rate_headers_allow_localized_and_explicit_mappings(admin):
    payload = "Source,报价币种,Rate,汇率日期,source\nUSD,CNY,7.125,2025-01-31,Test\n".encode("utf-8-sig")
    files = {"file": ("rates.csv", payload)}
    imported = call(admin, "POST", "/imports", files=files,
                    data={"mapping": '{"Exchange Rates":{"base_currency":"Source"}}', "preview": "false"}).json()
    assert imported["saved"] and imported["counts"]["Exchange Rates"]["created"] == 1

    duplicate = "基础币种,报价币种,Rate,汇率,汇率日期,来源\nUSD,CNY,7.125,7.25,2025-01-31,Test\n".encode()
    rejected = call(admin, "POST", "/imports", status=422, files={"file": ("rates.csv", duplicate)}).json()
    assert "duplicate column" in rejected["detail"]


def test_snapshot_csv_permissions_preview_rollback_and_import(app, admin):
    target = ledger(admin)
    existing = account(admin, target, "存款", currency="USD")
    user(admin)
    payload = "时间,存款,现金,备用账户\r\n2024/1/9,0,-12.35,\r\n2024/1/10,,15,\r\n".encode("gb18030")

    def upload(client, content=payload, *, preview=False, status=200):
        return call(client, "POST", "/imports", status=status, files={"file": ("bill.csv", content)},
                    data={"ledger_id": target, "preview": str(preview).lower()}).json()

    with TestClient(app, headers=HEADERS) as another:
        sign_in(another, "member")
        upload(another, status=404)
        call(another, "GET", "/imports/template", status=404, params={"ledger_id": target})
        member(admin, target, "VIEWER")
        upload(another, status=403)
        member(admin, target, "EDITOR")
        preview = upload(another, preview=True)
        assert not preview["saved"] and not preview["errors"]
        assert preview["counts"]["Account Snapshots"]["created"] == 3
        assert preview["counts"]["Accounts"] == {"created": 1, "existing": 1}
        repeated_date = payload.replace(b"2024/1/10", b"2024-01-09")
        assert "duplicate date" in upload(another, repeated_date, status=422)["detail"]
        invalid = payload.replace(b"15,", b"15.001,")
        failure = upload(another, invalid)
        assert not failure["saved"] and failure["errors"][0]["column"] == "现金"
        assert not call(admin, "GET", "/snapshots").json()
        assert [row["id"] for row in call(admin, "GET", "/accounts").json()] == [existing]
        assert upload(another)["saved"]
        assert upload(another)["counts"]["Account Snapshots"]["existing"] == 3

    accounts = call(admin, "GET", "/accounts").json()
    assert {row["name"]: row["currency"] for row in accounts} == {"存款": "USD", "现金": "CNY"}
    snapshots = call(admin, "GET", "/snapshots").json()
    assert {row["currency"] for row in snapshots} == {"CNY"}
    assert [row["balance"] for row in snapshots if row["account_id"] == existing] == ["0.00"]
    assert {row["balance"] for row in snapshots if row["account_id"] != existing} == {"-12.35", "15.00"}


def test_snapshot_xlsx_keeps_same_names_in_distinct_accounts(admin):
    call(admin, "PATCH", "/users/me/language", status=204, json={"language": "zh-CN"})
    target = ledger(admin)
    asset = account(admin, target, "=Cash")
    liability = account(admin, target, "=Cash")
    day = date(2025, 1, 9)
    call(admin, "POST", "/snapshots/batch", json={"items": [
        snapshot(asset, "0", day), snapshot(liability, "-10.25", day + timedelta(days=1)),
    ]})
    data = call(admin, "GET", "/exports/xlsx").content
    sheet = load_workbook(BytesIO(data))["Account Snapshots"]
    assert [cell.value for cell in sheet[1]] == ["时间", f"=Cash [A{asset}]", f"=Cash [A{liability}]"]
    assert all(cell.data_type == "s" for cell in sheet[1])
    assert [(row[1], row[2]) for row in list(sheet.values)[1:]] == [("0.00", None), (None, "-10.25")]
    parsed = call(admin, "POST", "/imports", files={"file": ("export.xlsx", data)}).json()
    assert not parsed["errors"] and parsed["counts"]["Account Snapshots"]["existing"] == 2
    template_data = call(admin, "GET", "/imports/template", params={"ledger_id": target}).content
    template = load_workbook(BytesIO(template_data))
    assert list(template["Account Snapshots"].values) == [tuple(cell.value for cell in sheet[1])]
    template["Account Snapshots"].append(["2025/1/11", "24", None])
    filled = BytesIO()
    template.save(filled)
    parsed = call(admin, "POST", "/imports", files={"file": ("template.xlsx", filled.getvalue())}).json()
    assert not parsed["errors"] and parsed["counts"]["Account Snapshots"]["created"] == 1


def test_workbook_headers_follow_language_and_import_in_either_locale(admin):
    target = ledger(admin)
    cash = account(admin, target, "现金")
    today = date.today()
    call(admin, "POST", "/snapshots/batch", json={"items": [snapshot(cash, "12", today)]})
    quote(admin, "USD", "CNY", "7.125", today)
    call(admin, "POST", "/financial-records", status=201, json={
        "ledger_id": target, "account_id": cash, "record_type": "INCOME", "granularity": "TRANSACTION",
        "record_date": str(today), "amount": "50", "currency": "CNY",
    })
    expected = {
        "Ledgers": ("账本键", "Ledger Key"),
        "Accounts": ("账户键", "Account Key"),
        "Account Snapshots": ("时间", "Date"),
        "Exchange Rates": ("基础币种", "Base Currency"),
        "Financial Records": ("账本键", "Ledger Key"),
        "Monthly Summary": ("日期", "Date"),
        "Balance Sheet": ("账本 ID", "Ledger ID"),
        "Net Worth History": ("日期", "Date"),
    }

    def download_workbook(endpoint, language_index):
        result = call(admin, "GET", endpoint, params={"ledger_id": target})
        book = load_workbook(BytesIO(result.content))
        sheet_names = list(expected) if endpoint == "/exports/xlsx" else list(expected)[:5]
        assert book.sheetnames == sheet_names + ["Metadata", "FinancialAnalysisTemplates"]
        assert [book[sheet]["A1"].value for sheet in sheet_names] == [expected[sheet][language_index] for sheet in sheet_names]
        assert book["Account Snapshots"]["B1"].value == "现金"
        return result.content

    call(admin, "PATCH", "/users/me/language", status=204, json={"language": "en"})
    download_workbook("/imports/template", 1)
    english_export = download_workbook("/exports/xlsx", 1)

    call(admin, "PATCH", "/users/me/language", status=204, json={"language": "zh-CN"})
    download_workbook("/imports/template", 0)
    chinese_export = download_workbook("/exports/xlsx", 0)

    def check_reimport(content):
        result = call(admin, "POST", "/imports", files={"file": ("export.xlsx", content)}).json()
        assert not result["errors"]
        assert all(count == {"created": 0, "existing": 1} for count in result["counts"].values())

    check_reimport(english_export)
    call(admin, "PATCH", "/users/me/language", status=204, json={"language": "en"})
    check_reimport(chinese_export)


def test_current_month_records_and_voiding(app, admin):
    book = ledger(admin)
    item = {"ledger_id": book, "record_type": "INCOME", "amount": "3000.50",
            "record_date": str(date.today()), "currency": "CNY"}
    row = call(admin, "POST", "/financial-records", status=201, json=item).json()
    assert call(admin, "GET", "/dashboard").json()["recorded_income"] == "3000.50"
    item["amount"] = "3500.50"
    call(admin, "PUT", f"/financial-records/{row['id']}", json=item)
    assert call(admin, "GET", "/financial-records").json()[0]["amount"] == "3500.50"
    call(admin, "DELETE", f"/financial-records/{row['id']}", status=204)
    assert call(admin, "GET", "/financial-records").json() == []
    assert call(admin, "GET", "/dashboard").json()["recorded_income"] is None
    with app.state.engine.connect() as db:
        assert db.exec_driver_sql("SELECT voided_at FROM financial_records").scalar() is not None


@pytest.mark.sqlite_only
@pytest.mark.parametrize("sqlite_encryption", [True, False], indirect=True)
def test_backup_and_restore_with_pre_restore_copy(app, admin, tmp_path, sqlite_encryption):
    assert call(admin, "GET", "/auth/status").json()["sqlite_backups_available"]
    old = ledger(admin, "Before")
    output = call(admin, "POST", "/backups")
    assert output.content.startswith(b"SQLite format 3\x00") == (not sqlite_encryption)
    saved = tmp_path / "saved.sqlite3"
    saved.write_bytes(output.content)
    after = ledger(admin, "After")
    installed = Path(app.state.engine.url.database)
    app.state.engine.dispose()
    before = restore(installed, saved, tmp_path / "backups")
    assert before.exists()
    call(admin, "GET", "/ledgers", status=401)
    sign_in(admin, "admin")
    assert [row["id"] for row in call(admin, "GET", "/ledgers").json()] == [old]
    assert before.read_bytes().startswith(b"SQLite format 3\x00") == (not sqlite_encryption)
    with closing(connect_sqlite(before)) as db:
        assert db.execute("SELECT id FROM ledgers ORDER BY id").fetchall() == [(old,), (after,)]


def test_server_databases_use_native_backup_tools(app, admin):
    if app.state.engine.dialect.name == "sqlite":
        pytest.skip("Requires a database server")
    assert not call(admin, "GET", "/auth/status").json()["sqlite_backups_available"]
    assert call(admin, "POST", "/backups", status=409).json()["detail"] == "Use the database server's backup tools"


def test_private_workspaces_and_restore(admin):
    owner = ledger(admin)
    key = account(admin, owner)
    path = "/analysis-templates"
    stamp = "2026-01-01T00:00:00.000Z"
    item = {
        "name": "滚动", "id": "0001", "description": "月度" * 18000, "schema_version": 1,
        "created_at": stamp, "updated_at": stamp,
        "query": {"period": "recent", "recent": {"count": 12, "unit": "months"}, "granularity": "week",
                  "ledgerIds": [owner], "accountId": key, "ledgerType": "", "accountType": "", "currency": "CNY"},
        "workspace": {"layout": 2, "charts": [{
            "id": 1, "title": "账户", "type": "area", "metric": "assets", "dimension": "account",
            "indicators": [], "showLegend": True, "seriesStyles": {f"account:{key}": {"symbol": "diamond"}},
        }]},
    }
    payload = {"revision": 0, "items": [item]}
    style = item["workspace"]["charts"][0]["seriesStyles"][f"account:{key}"]
    style.update(color="invalid", symbolSize=19, lineWidth=True, smooth=1)
    call(admin, "PUT", path, json=payload)
    for field in ("color", "symbolSize", "lineWidth", "smooth"):
        del style[field]
    assert call(admin, "GET", path).json()["items"] == [item]
    call(admin, "PUT", path, json=payload, status=409)
    backup = call(admin, "GET", "/exports/xlsx?scope=templates").content
    call(admin, "PUT", path, json={"revision": 1, "items": []})
    files = {"file": ("backup.xlsx", backup)}
    assert not call(admin, "POST", "/imports", files=files).json()["saved"]
    assert call(admin, "GET", path).json()["items"] == []
    assert call(admin, "POST", "/imports", files=files, data={"preview": "false"}).json()["saved"]
    assert call(admin, "GET", path).json()["items"] == [item]
    user(admin)
    call(admin, "POST", "/auth/logout", status=204)
    call(admin, "POST", "/auth/login", json={"username": "member", "password": PASSWORD})
    assert call(admin, "GET", path).json()["items"] == []
    call(admin, "PUT", path, json=payload, status=404)


def test_decimal_json_number_tokens(admin):
    owner = account(admin, ledger(admin))
    data = snapshot(owner, "literal", date(2025, 1, 1), currency="KWD")
    import json
    raw = json.dumps(data).replace('"literal"', '9007199254740.993')
    result = call(admin, "POST", "/snapshots", content=raw, headers={"Content-Type": "application/json"}, status=201)
    assert result.json()["balance"] == "9007199254740.993"
    assert call(admin, "GET", "/snapshots").json()[0]["balance"] == "9007199254740.993"
    tail = snapshot(owner, "3704.099999999999")
    call(admin, "POST", "/snapshots", json=tail, status=422)
    tail["balance"] = 3704.099999999999
    assert call(admin, "POST", "/snapshots", json=tail, status=201).json()["balance"] == "3704.10"
