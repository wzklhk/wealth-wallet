import csv
import io
from datetime import date, datetime
from zipfile import ZipFile

from fastapi import HTTPException
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from ..models import Account, FinancialRecord, Ledger, Membership, Snapshot
from ..schemas import AccountData, LedgerData, RateData, RecordData, SnapshotData
from ..security import WRITERS, ledger_access
from .entries import add_account, add_ledger, current_rates, money_values, record_fields, save_rate, save_snapshot
from .reporting import finance_totals, months, valuation

SHEETS = {
    "Ledgers": ("ledger_key", *LedgerData.model_fields),
    "Accounts": ("account_key", "ledger_key", *AccountData.model_fields),
    "Account Snapshots": ("account_key", *[key for key in SnapshotData.model_fields if key != "account_id"]),
    "Exchange Rates": ("base_currency", "quote_currency", "rate", "rate_date", "source"),
    "Financial Records": ("ledger_key", "account_key", *[
        key for key in RecordData.model_fields if key not in ("account_id", "ledger_id")
    ]),
}
REQUIRED = {
    "Ledgers": {"ledger_key", "name"},
    "Accounts": {"account_key", "ledger_key", "name"},
    "Account Snapshots": {"account_key", "snapshot_date", "balance"},
    "Exchange Rates": set(SHEETS["Exchange Rates"]),
    "Financial Records": {"ledger_key", "record_date", "record_type", "amount", "currency"},
}
REPORTS = {
    "Monthly Summary": ("date", "currency", "recorded_income", "recorded_expense", "recorded_investment_pl",
                        "recorded_savings", "savings_rate"),
    "Balance Sheet": ("ledger_id", "name", "balance_type", "currency", "original", "rate", "converted",
                      "snapshot_date", "status", "issue"),
    "Net Worth History": ("date", "currency", "assets", "liabilities", "net_worth", "complete"),
}


def xlsx_bytes(data: dict, *, include_reports=False) -> bytes:
    book = Workbook()
    book.remove(book.active)
    headers = {**SHEETS, **REPORTS} if include_reports else SHEETS
    for name, keys in headers.items():
        sheet = book.create_sheet(name)
        sheet.append(list(keys))
        sheet.freeze_panes = "A2"
        for cell in sheet[1]:
            cell.fill = PatternFill("solid", fgColor="4D3DD2")
            cell.font = Font(color="FFFFFF", bold=True)
            sheet.column_dimensions[cell.column_letter].width = max(16, len(cell.value) + 3)
        for row in data.get(name, []):
            sheet.append([row.get(key) for key in keys])
            for cell in sheet[sheet.max_row]:
                # Account names, descriptions and other text must round-trip literally.
                if isinstance(cell.value, str):
                    cell.data_type = "s"
        sheet.auto_filter.ref = sheet.dimensions
    output = io.BytesIO()
    book.save(output)
    return output.getvalue()


def worksheet_rows(name, rows, mapping):
    raw_header = next(rows, None)
    if not raw_header:
        return
    names = [str(value).strip() if value is not None else "" for value in raw_header]
    aliases = mapping.get(name, {})
    # Older workbooks stored the snapshot currency in the account definition.
    keys = (*SHEETS[name], "currency") if name == "Accounts" else SHEETS[name]
    if any(key not in keys for key in aliases):
        raise HTTPException(422, f"{name}: field mapping contains unknown canonical fields")
    allowed = {key: aliases.get(key, key) for key in keys}
    if len(set(allowed.values())) != len(allowed):
        raise HTTPException(422, f"{name}: one header cannot map to two fields")
    fields = {}
    for key, header in allowed.items():
        if names.count(header) > 1:
            raise HTTPException(422, f"{name}: duplicate column {header}")
        if header in names:
            fields[key] = names.index(header)
    if not REQUIRED[name] <= fields.keys():
        raise HTTPException(422, f"{name}: missing columns {', '.join(sorted(REQUIRED[name] - fields.keys()))}")
    for number, row in enumerate(rows, 2):
        if number > 5001:
            raise HTTPException(422, f"{name}: maximum 5000 rows")
        if not any(value is not None and value != "" for value in row):
            continue
        data = {}
        for key, index in fields.items():
            if index >= len(row) or row[index] is None or row[index] == "":
                continue
            value = row[index]
            data[key] = value.date() if isinstance(value, datetime) else value
        yield name, number, data


def uploaded_rows(content: bytes, filename: str, mapping: dict) -> list:
    for sheet, fields in mapping.items():
        if sheet not in SHEETS or not isinstance(fields, dict) or not all(isinstance(v, str) for v in fields.values()):
            raise HTTPException(422, "Field mapping must use a sheet name and canonical-to-uploaded header pairs")
    try:
        if filename.lower().endswith(".csv"):
            reader = csv.reader(io.StringIO(content.decode("utf-8-sig")))
            return list(worksheet_rows("Exchange Rates", reader, mapping))
        if not filename.lower().endswith(".xlsx"):
            raise HTTPException(422, "Choose an .xlsx workbook or an exchange-rate .csv")
        with ZipFile(io.BytesIO(content)) as archive:
            if sum(item.file_size for item in archive.infolist()) > 25_000_000:
                raise HTTPException(413, "Uncompressed workbook exceeds 25 MB")
        book = load_workbook(io.BytesIO(content), read_only=True, data_only=False, keep_links=False)
        try:
            if not set(SHEETS).intersection(book.sheetnames):
                raise HTTPException(422, "Workbook has no recognized import sheets")
            result = []
            for name in SHEETS:
                if name in book.sheetnames:
                    sheet = book[name]
                    if sheet.max_column and sheet.max_column > 128:
                        raise HTTPException(422, f"{name}: too many columns")
                    sheet.reset_dimensions()

                    def clean_rows():
                        for row in sheet.iter_rows(max_col=129):
                            if row[128].value is not None:
                                raise HTTPException(422, f"{name}: too many columns")
                            if any(cell.data_type in ("f", "e") for cell in row):
                                raise HTTPException(422, f"{name}: use values instead of formulas or error cells")
                            yield [cell.value for cell in row[:128]]

                    result.extend(worksheet_rows(name, clean_rows(), mapping))
            return result
        finally:
            book.close()
    except HTTPException:
        raise
    except (OSError, ValueError, KeyError, TypeError, SyntaxError, RuntimeError) as error:
        raise HTTPException(422, "Cannot read the workbook or CSV") from error
    except Exception as error:
        # Spreadsheet parsers use format-specific exceptions for broken ZIP/XML files.
        raise HTTPException(422, "Invalid workbook or CSV") from error


def import_entries(db, user, rows, *, preview: bool):
    counts = {name: {"created": 0, "existing": 0} for name in SHEETS}
    problems = []
    ledgers = {}
    accounts = {}
    legacy_account_currencies = {}

    def lookup(mapping, data, key, optional=False):
        value = data.pop(key, None)
        if value is None and optional:
            return None
        if value is None or str(value) not in mapping:
            raise HTTPException(422, f"Provide the referenced {key} in its definition sheet")
        return mapping[str(value)]

    for sheet, number, raw in rows:
        data = dict(raw)
        key = None
        mapping = None
        try:
            with db.begin_nested():
                if sheet == "Ledgers":
                    key, mapping = str(data.pop("ledger_key", "")).strip(), ledgers
                    item = LedgerData(**data)
                    candidates = list(db.scalars(select(Ledger).join(Membership).where(
                        Membership.user_id == user.id, Ledger.name == item.name, Ledger.type == item.type,
                    ).limit(2)))
                    if len(candidates) > 1:
                        raise HTTPException(409, "Ambiguous ledger name and type")
                    existing = candidates[0] if candidates else None
                    if existing:
                        ledger_access(db, user, existing.id, roles=WRITERS)
                    row = existing or add_ledger(db, user, item)
                elif sheet == "Accounts":
                    key, mapping = str(data.pop("account_key", "")).strip(), accounts
                    ledger_id = lookup(ledgers, data, "ledger_key")
                    legacy_currency = data.pop("currency", None)
                    item = AccountData(**data)
                    matches = list(db.scalars(select(Account).where(
                        Account.ledger_id == ledger_id, Account.name == item.name,
                        Account.balance_type == item.balance_type,
                    ).limit(2)))
                    if len(matches) > 1 or (matches and matches[0].id in legacy_account_currencies):
                        raise HTTPException(409, "Ambiguous account name and balance type")
                    existing = matches[0] if matches else None
                    row = existing or add_account(db, user, ledger_id, item)
                elif sheet == "Account Snapshots":
                    account_id = lookup(accounts, data, "account_key")
                    legacy_currency = legacy_account_currencies[account_id]
                    if legacy_currency is not None:
                        data.setdefault("currency", legacy_currency)
                    item = SnapshotData(account_id=account_id, **data)
                    existing = db.scalar(select(Snapshot).filter_by(account_id=account_id, snapshot_date=item.snapshot_date))
                    row = save_snapshot(db, user, item)
                elif sheet == "Exchange Rates":
                    item = RateData(**data)
                    if not user.is_admin:
                        # Exported global quotes are safe to recognize, but only admins may add them.
                        existing = db.scalar(current_rates().filter_by(
                            base_currency=item.base_currency, quote_currency=item.quote_currency, rate_date=item.rate_date,
                        ))
                        if not existing or existing.source != item.source or item.rate != type(item.rate)(existing.rate):
                            raise HTTPException(403, "Only administrators may edit shared exchange rates")
                        row = existing
                    else:
                        existing = db.scalar(current_rates().filter_by(
                            base_currency=item.base_currency, quote_currency=item.quote_currency, rate_date=item.rate_date,
                        ))
                        row = save_rate(db, item)
                else:
                    ledger_id = lookup(ledgers, data, "ledger_key")
                    account_id = lookup(accounts, data, "account_key", optional=True)
                    fields = record_fields(db, user, RecordData(ledger_id=ledger_id, account_id=account_id, **data))
                    existing = db.scalar(select(FinancialRecord).filter_by(**fields)
                                         .where(FinancialRecord.voided_at.is_(None)).limit(1))
                    row = existing or FinancialRecord(**fields, created_by=user.id)
                    if not existing:
                        db.add(row)
                if mapping is not None and (not key or key in mapping):
                    raise HTTPException(422, "Missing or repeated workbook key")
                db.flush()
            if mapping is not None:
                mapping[key] = row.id
            if sheet == "Accounts":
                legacy_account_currencies[row.id] = legacy_currency
            counts[sheet]["existing" if existing else "created"] += 1
        except ValidationError as error:
            problems.append({"sheet": sheet, "row": number, "message": "; ".join(
                f"{'.'.join(map(str, issue['loc']))}: {issue['msg']}" for issue in error.errors(include_input=False)
            )})
        except (HTTPException, IntegrityError) as error:
            problems.append({"sheet": sheet, "row": number,
                             "message": str(error.detail) if isinstance(error, HTTPException) else "Database constraint violation"})
        if len(problems) >= 100:
            break
    if preview or problems:
        db.rollback()
    else:
        db.commit()
    return {"preview": preview, "saved": not preview and not problems, "counts": counts, "errors": problems[:100]}


def export_entries(db, user, ledgers):
    ids = [ledger.id for ledger, _ in ledgers]
    accounts = list(db.scalars(select(Account).where(Account.ledger_id.in_(ids)).order_by(Account.id)))
    account_ids = [row.id for row in accounts]
    snapshots = list(db.scalars(select(Snapshot).where(Snapshot.account_id.in_(account_ids))
                                .order_by(Snapshot.snapshot_date, Snapshot.id)))
    records = list(db.scalars(select(FinancialRecord).where(FinancialRecord.ledger_id.in_(ids),
                                                           FinancialRecord.voided_at.is_(None))
                              .order_by(FinancialRecord.record_date, FinancialRecord.id)))
    output = {
        "Ledgers": [{"ledger_key": f"L{row.id}", **{k: getattr(row, k) for k in LedgerData.model_fields}}
                    for row, _ in ledgers],
        "Accounts": [{"account_key": f"A{row.id}", "ledger_key": f"L{row.ledger_id}",
                      **{k: getattr(row, k) for k in AccountData.model_fields}} for row in accounts],
        "Account Snapshots": [{"account_key": f"A{row.account_id}", **money_values(row)} for row in snapshots],
        "Exchange Rates": [{k: getattr(row, k) for k in SHEETS["Exchange Rates"]}
                           for row in db.scalars(current_rates())],
        "Financial Records": [{"ledger_key": f"L{row.ledger_id}",
                               "account_key": f"A{row.account_id}" if row.account_id else None, **money_values(row)}
                              for row in records],
    }
    today = date.today()
    code = user.base_currency
    dates = [row.snapshot_date for row in snapshots] + [row.record_date for row in records]
    start = min((day for day in dates if day <= today), default=today)
    report = valuation(db, ledgers, today, code)
    output["Balance Sheet"] = report["accounts"]
    output["Monthly Summary"] = []
    output["Net Worth History"] = []
    for period_start, end in months(start.replace(day=1), today):
        month = finance_totals(db, ids, period_start, end, code)
        output["Monthly Summary"].append({**month, "date": end, "currency": code})
        totals = report if end == today else valuation(db, ledgers, end, code)
        output["Net Worth History"].append({key: totals[key] for key in REPORTS["Net Worth History"]})
    return output
