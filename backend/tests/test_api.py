import sqlite3
from contextlib import closing
from datetime import date, timedelta
from io import BytesIO
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy.exc import OperationalError

from app.db import connect_sqlite
from app.maintenance import encrypt, restore
from app.services.workbooks import xlsx_bytes
from conftest import HEADERS, PASSWORD

API = "/api"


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


def snapshot(account_id, amount, day=None):
    return {"account_id": account_id, "balance": str(amount), "snapshot_date": (day or date.today()).isoformat()}


def quote(admin, base, target, value, day, **kwargs):
    return call(admin, "POST", "/exchange-rates", status=201, json={
        "base_currency": base, "quote_currency": target, "rate": value,
        "rate_date": str(day), "source": "Test", **kwargs,
    }).json()


def test_auth_setup_password_session_and_csrf(app, admin):
    with TestClient(app) as visitor, TestClient(app, headers=HEADERS) as another:
        assert call(visitor, "GET", "/auth/status").json()["initialized"]
        assert call(visitor, "GET", "/health").json()["status"] == "ok"
        call(visitor, "GET", "/ledgers", status=401)
        call(visitor, "POST", "/auth/login", status=403, json={"username": "owner", "password": PASSWORD})
        call(another, "POST", "/auth/setup", status=409,
             json={"username": "other", "display_name": "Other", "password": PASSWORD})
        session = sign_in(another, "owner")
        assert "HttpOnly" in session.headers["Set-Cookie"]
        call(admin, "PUT", "/users/me", json={"display_name": "Updated", "base_currency": "JPY", "language": "en"})
        assert call(admin, "GET", "/settings").json()["base_currency"] == "JPY"
        call(admin, "PUT", "/users/me/password", status=204,
             json={"current_password": PASSWORD, "new_password": "a-different-password"})
        call(another, "GET", "/users/me", status=401)
        call(admin, "GET", "/users/me")
        call(admin, "POST", "/auth/logout", status=204)
        call(admin, "GET", "/users/me", status=401)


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
        assert [row["id"] for row in call(another, "GET", "/accounts").json()] == [savings]
        assert call(another, "GET", "/snapshots/draft", params={"day": today}).json() == []
        assert call(another, "GET", "/analytics/balance-sheet", params={"ledger_id": shared}).json()["net_worth"] == "250.00"
        call(another, "GET", f"/accounts/{secret}", status=404)
        call(another, "GET", "/snapshots", status=404, params={"account_id": secret})
        call(another, "GET", "/analytics", status=404, params={"ledger_id": private})
        call(another, "GET", "/exports/json", status=404, params={"ledger_id": private})
        call(another, "POST", "/backups", status=403)
        call(another, "POST", "/snapshots/batch", status=403, json={"items": [snapshot(savings, 260)]})
        call(another, "PUT", f"/ledgers/{shared}/preferences", json={"include_in_total": False})
        assert call(another, "GET", "/dashboard").json()["net_worth"] == "0.00"
        result = call(another, "GET", "/dashboard", params=[("ledger_id", shared), ("ledger_id", shared)]).json()
        assert result["net_worth"] == "250.00" and len(result["ledgers"]) == 1
        assert call(admin, "GET", "/dashboard").json()["net_worth"] == "1150.00"
        member(admin, shared, "EDITOR")
        assert [row["id"] for row in call(another, "GET", "/snapshots/draft", params={"day": today}).json()] == [savings]
        call(another, "POST", "/snapshots/batch", json={
            "items": [snapshot(savings, 270, today - timedelta(days=1))],
        })
        call(another, "PUT", f"/ledgers/{shared}/members/owner", status=403, json={"role": "VIEWER"})
        call(admin, "PUT", f"/ledgers/{shared}/members/owner", status=409, json={"role": "VIEWER"})
        call(admin, "DELETE", f"/ledgers/{shared}/members/member", status=204)
        assert not call(another, "GET", "/exports/json").json()["Accounts"]
        call(another, "GET", f"/accounts/{savings}", status=404)


def test_snapshot_batch_rollback_history_preview_and_archive(admin):
    current, prev = date.today(), date.today() - timedelta(days=3)
    book = ledger(admin)
    cash = account(admin, book)
    debt = account(admin, book, "Debt", balance_type="LIABILITY")
    call(admin, "POST", "/snapshots/batch", status=404,
         json={"items": [snapshot(cash, "12.05"), snapshot(9999, 42)]})
    assert not call(admin, "GET", "/snapshots").json()
    call(admin, "POST", "/snapshots/batch",
         json={"items": [snapshot(cash, "100.05", prev), snapshot(debt, "20.00", prev)]})
    planned = call(admin, "POST", "/snapshots/preview",
                   json={"items": [snapshot(cash, "120.20")]}).json()
    assert planned["changes"][0]["change"] == "20.15"
    assert planned["ledgers"][0]["net_worth"] == "100.20"
    assert call(admin, "GET", "/dashboard").json()["net_worth"] == "80.05"
    call(admin, "POST", "/snapshots/batch", json={"items": [snapshot(cash, "120.20")]})
    call(admin, "POST", "/snapshots/batch", status=409, json={"items": [snapshot(cash, "125.20")]})
    call(admin, "POST", "/snapshots/batch", json={"items": [snapshot(cash, "125.20")], "confirm_changes": True})
    call(admin, "PUT", f"/accounts/{cash}", status=409, json={"name": "Checking", "currency": "USD"})
    call(admin, "POST", f"/accounts/{cash}/archive", status=409, json={})
    call(admin, "POST", f"/accounts/{cash}/archive", json={"confirm_nonzero": True})
    assert call(admin, "GET", "/dashboard", params={"day": prev}).json()["net_worth"] == "80.05"
    assert call(admin, "GET", "/dashboard", params={"day": current}).json()["net_worth"] == "-20.00"
    missing = call(admin, "GET", "/dashboard", params={"day": prev - timedelta(days=1)}).json()
    assert missing["net_worth"] is None and all(row["issue"] == "MISSING_SNAPSHOT" for row in missing["accounts"])


def test_fx_direct_inverse_cross_precision_and_provenance(admin):
    book = ledger(admin)
    foreign = account(admin, book, "USD", currency="USD", is_investable=True)
    debt = account(admin, book, "JPY", currency="JPY", balance_type="LIABILITY")
    prev = date.today() - timedelta(days=1)
    call(admin, "POST", "/snapshots/batch", status=422, json={"items": [snapshot(debt, "1.5", prev)]})
    call(admin, "POST", "/snapshots/batch", json={"items": [snapshot(foreign, "10.05", prev), snapshot(debt, "100", prev)]})
    first = quote(admin, "USD", "EUR", "0.8", prev)
    quote(admin, "EUR", "CNY", "9.00", prev)
    quote(admin, "CNY", "JPY", "20", prev)
    today = call(admin, "GET", "/dashboard").json()
    assert today["net_worth"] == "67.36"
    assert today["investable_assets"] == "72.36"
    assert today["accounts"][0]["status"] == "CARRIED_FORWARD"
    assert [item["id"] for item in today["accounts"][0]["rate_path"]][0] == first["id"]
    assert today["accounts"][1]["rate_path"][0]["inverse"]
    assert call(admin, "GET", "/dashboard", params={"currency": "USD"}).json()["accounts"][0]["original"] == "10.05"
    older = call(admin, "GET", "/dashboard", params={"day": prev - timedelta(days=1)}).json()
    assert older["net_worth"] is None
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
    day = date.today()
    content = {
        "Ledgers": [{"ledger_key": "l", "name": "=Literal Ledger"}],
        "Accounts": [{"ledger_key": "l", "account_key": "a", "name": "Cash"}],
        "Account Snapshots": [{"account_key": "a", "snapshot_date": day, "balance": "120.05"}],
    }

    def upload(data, preview):
        return call(admin, "POST", "/imports", data={"preview": preview},
                    files={"file": ("records.xlsx", xlsx_bytes(data))}).json()

    assert not upload(content, "true")["saved"]
    assert not call(admin, "GET", "/ledgers").json()
    invalid = {**content, "Account Snapshots": [{"account_key": "a", "snapshot_date": day, "balance": "120.005"}]}
    issues = upload(invalid, "false")
    assert issues["errors"] and not call(admin, "GET", "/ledgers").json()
    assert upload(content, "false")["saved"]
    assert upload(content, "false")["counts"]["Account Snapshots"]["existing"] == 1
    assert len(call(admin, "GET", "/snapshots").json()) == 1
    result = call(admin, "GET", "/exports/xlsx")
    workbook = load_workbook(BytesIO(result.content), data_only=False)
    literal = workbook["Ledgers"]["B2"]
    assert literal.value == "=Literal Ledger" and literal.data_type == "s"
    assert len(workbook.sheetnames) == 8
    assert load_workbook(BytesIO(call(admin, "GET", "/imports/template").content)).sheetnames == workbook.sheetnames[:5]


def test_csv_rate_field_mapping(admin):
    payload = b"From,To,Price,Day,Provider\nUSD,CNY,7.125,2025-01-31,Test\n"
    response = call(admin, "POST", "/imports",
                    files={"file": ("rates.csv", payload)},
                    data={"preview": "false", "mapping": '{"Exchange Rates":{"base_currency":"From","quote_currency":"To","rate":"Price","rate_date":"Day","source":"Provider"}}'})
    assert response.json()["saved"]
    assert call(admin, "GET", "/exchange-rates").json()[0]["rate"] == "7.125"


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


def test_sqlite_requires_password(app, admin, monkeypatch):
    ledger(admin, "Encrypted ledger")
    installed = Path(app.state.engine.url.database)
    with closing(sqlite3.connect(installed)) as db, pytest.raises(sqlite3.DatabaseError):
        db.execute("SELECT name FROM ledgers")
    app.state.engine.dispose()
    with monkeypatch.context() as settings:
        settings.delenv("SQLITE_PASSWORD")
        with pytest.raises(OperationalError, match="Set SQLITE_PASSWORD"):
            app.state.engine.connect()
        settings.setenv("SQLITE_PASSWORD", "wrong password")
        with pytest.raises(OperationalError, match="Check SQLITE_PASSWORD"):
            app.state.engine.connect()
    assert [row["name"] for row in call(admin, "GET", "/ledgers").json()] == ["Encrypted ledger"]


def test_backup_and_restore_with_pre_restore_copy(app, admin, tmp_path):
    old = ledger(admin, "Before")
    output = call(admin, "POST", "/backups")
    assert not output.content.startswith(b"SQLite format 3\x00")
    saved = tmp_path / "saved.sqlite3"
    saved.write_bytes(output.content)
    with closing(connect_sqlite(saved)) as db:
        assert db.execute("SELECT id FROM ledgers").fetchall() == [(old,)]
    after = ledger(admin, "After")
    installed = Path(app.state.engine.url.database)
    app.state.engine.dispose()
    before = restore(installed, saved, tmp_path / "backups")
    assert before.exists()
    call(admin, "GET", "/ledgers", status=401)
    sign_in(admin, "owner")
    assert [row["id"] for row in call(admin, "GET", "/ledgers").json()] == [old]
    assert not before.read_bytes().startswith(b"SQLite format 3\x00")
    with closing(connect_sqlite(before)) as db:
        assert db.execute("SELECT id FROM ledgers ORDER BY id").fetchall() == [(old,), (after,)]


def test_encrypt_existing_plaintext_database(tmp_path, monkeypatch):
    plaintext = tmp_path / "old wallet.sqlite3"
    encrypted = tmp_path / "encrypted wallet.sqlite3"
    monkeypatch.setenv("SQLITE_PASSWORD", "test SQLite password '带引号'")
    with closing(sqlite3.connect(plaintext)) as db:
        db.executescript("""
            CREATE TABLE alembic_version (version_num TEXT PRIMARY KEY);
            INSERT INTO alembic_version VALUES ('0002');
            CREATE TABLE ledgers (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
            INSERT INTO ledgers VALUES (42, 'Archive');
            PRAGMA user_version=7;
        """)
    original = plaintext.read_bytes()

    encrypt(plaintext, encrypted)

    assert plaintext.read_bytes() == original
    assert not encrypted.read_bytes().startswith(b"SQLite format 3\x00")
    with closing(connect_sqlite(encrypted)) as db:
        assert db.execute("SELECT * FROM ledgers").fetchall() == [(42, "Archive")]
        assert db.execute("SELECT version_num FROM alembic_version").fetchone() == ("0002",)
        assert db.execute("PRAGMA user_version").fetchone() == (7,)
    with pytest.raises(FileExistsError):
        encrypt(plaintext, encrypted)
