import json
from . import templates
import csv
import io
from collections import Counter, defaultdict
from datetime import date, datetime
from itertools import chain
from unicodedata import east_asian_width
from zipfile import ZipFile

from fastapi import HTTPException
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from ..config import DEFAULT_LANGUAGE
from ..models import Account, FinancialRecord, Ledger, Membership, Snapshot
from ..schemas import AccountData, LedgerData, RateData, RecordData, SnapshotData
from ..security import WRITERS, ledger_access
from .entries import add_account, add_ledger, current_rates, money_values, record_fields, save_rate, save_snapshot
from .reporting import finance_totals, months, valuation
from .snapshot_tables import DATE_HEADERS, SHEET as SNAPSHOTS, account_columns, snapshot_table, snapshot_table_rows, table_value
from .workbook_headers import COLUMN_LABELS, column_aliases

SHEETS = {
    "Ledgers": ("ledger_key", *LedgerData.model_fields),
    "Accounts": ("account_key", "ledger_key", *AccountData.model_fields),
    SNAPSHOTS: ("account_key", *[key for key in SnapshotData.model_fields if key != "account_id"]),
    "Exchange Rates": ("base_currency", "quote_currency", "rate", "rate_date", "source"),
    "Financial Records": ("ledger_key", "account_key", *[
        key for key in RecordData.model_fields if key not in ("account_id", "ledger_id")
    ]),
}
REQUIRED = {
    "Ledgers": {"ledger_key", "name"},
    "Accounts": {"account_key", "ledger_key", "name"},
    SNAPSHOTS: {"account_key", "snapshot_date", "balance"},
    "Exchange Rates": set(SHEETS["Exchange Rates"]),
    "Financial Records": {"ledger_key", "record_date", "record_type", "amount", "currency"},
}
REPORTS = {
    "Monthly Summary": ("date", "currency", "recorded_income", "recorded_expense", "recorded_investment_pl",
                        "recorded_savings", "savings_rate"),
    "Balance Sheet": ("ledger_id", "name", "currency", "original", "rate", "converted",
                      "snapshot_date", "status", "issue"),
    "Net Worth History": ("date", "currency", "assets", "liabilities", "net_worth", "complete"),
}


def xlsx_bytes(data: dict, *, include_reports=False, language: str = DEFAULT_LANGUAGE) -> bytes:
    book = Workbook()
    book.properties.subject = "Wealth Wallet v2"
    book.remove(book.active)
    headers = {**SHEETS, **REPORTS} if include_reports else SHEETS
    language_index = 1 if language == "en" else 0
    for name, keys in headers.items():
        sheet = book.create_sheet(name)
        rows = snapshot_table(data, language=language) if name == SNAPSHOTS else chain(
            [[COLUMN_LABELS[key][language_index] for key in keys]],
            ([row.get(key) for key in keys] for row in data.get(name, [])),
        )
        for row in rows:
            sheet.append(row)
            for cell in sheet[sheet.max_row]:
                # User-entered text, including account headers, must round-trip literally.
                if isinstance(cell.value, str):
                    cell.data_type = "s"
        sheet.freeze_panes = "B2" if name == SNAPSHOTS else "A2"
        for cell in sheet[1]:
            cell.fill = PatternFill("solid", fgColor="4D3DD2")
            cell.font = Font(color="FFFFFF", bold=True)
            width = sum(2 if east_asian_width(char) in ("W", "F") else 1 for char in cell.value)
            sheet.column_dimensions[cell.column_letter].width = min(255, max(16, width + 3))
        sheet.auto_filter.ref = sheet.dimensions
    meta = book.create_sheet("Metadata")
    meta.append(["version", "exported_at", "scope"])
    meta.append([2, datetime.now().isoformat(), data.get("scope", "all")])
    configs = book.create_sheet(templates.SHEET)
    configs.append(["id", "part", "parts", "config_json"])
    for item in data.get(templates.SHEET, []):
        raw = json.dumps(item, ensure_ascii=True, separators=(",", ":"))
        parts = [raw[i:i+15000] for i in range(0, len(raw), 15000)]
        for i, chunk in enumerate(parts, 1):
            configs.append([item["id"], i, len(parts), chunk])
            configs.cell(configs.max_row, 4).data_type = "s"
    output = io.BytesIO()
    book.save(output)
    return output.getvalue()


def worksheet_rows(name, rows, mapping):
    raw_header = next(rows, None)
    if not raw_header:
        return
    names = [table_value(value) for value in raw_header]
    aliases = mapping.get(name, {})
    # Older workbooks stored the sign in the account definition.
    keys = (*SHEETS[name], "balance_type") if name == "Accounts" else SHEETS[name]
    if any(key not in keys for key in aliases):
        raise HTTPException(422, f"{name}: field mapping contains unknown canonical fields")
    if len({aliases.get(key, key) for key in keys}) != len(keys):
        raise HTTPException(422, f"{name}: one header cannot map to two fields")
    positions = defaultdict(list)
    for index, header in enumerate(names):
        positions[header].append(index)
    fields = {}
    used = set()
    for key in keys:
        matches = [index for label in column_aliases(key, aliases) for index in positions.get(label, ())]
        if len(matches) > 1:
            raise HTTPException(422, f"{name}: duplicate column {names[matches[0]]}")
        if matches:
            index = matches[0]
            if index in used:
                raise HTTPException(422, f"{name}: one header cannot map to two fields")
            fields[key] = index
            used.add(index)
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


def matches_required_columns(name, header, mapping):
    aliases = mapping.get(name, {})
    names = {table_value(value) for value in header}
    return all(names.intersection(column_aliases(key, aliases)) for key in REQUIRED[name])


def uploaded_rows(content: bytes, filename: str, mapping: dict) -> list:
    for sheet, fields in mapping.items():
        if sheet not in SHEETS or not isinstance(fields, dict) or not all(isinstance(v, str) for v in fields.values()):
            raise HTTPException(422, "Field mapping must use a sheet name and canonical-to-uploaded header pairs")
    try:
        if filename.lower().endswith(".csv"):
            try:
                decoded = content.decode("utf-8-sig")
            except UnicodeDecodeError:
                decoded = content.decode("gb18030")
            reader = csv.reader(io.StringIO(decoded, newline=""), strict=True)
            header = next(reader, [])
            rows = chain([header], reader)
            if (header and table_value(header[0]).lower() in DATE_HEADERS
                    and not matches_required_columns("Exchange Rates", header, mapping)):
                return list(snapshot_table_rows(rows))
            return list(worksheet_rows("Exchange Rates", rows, mapping))
        if not filename.lower().endswith(".xlsx"):
            raise HTTPException(422, "Choose an .xlsx workbook or a .csv file")
        with ZipFile(io.BytesIO(content)) as archive:
            if sum(item.file_size for item in archive.infolist()) > 25_000_000:
                raise HTTPException(413, "Uncompressed workbook exceeds 25 MB")
        book = load_workbook(io.BytesIO(content), read_only=True, data_only=False, keep_links=False)
        try:
            subject = book.properties.subject or ""
            if subject.startswith("Wealth Wallet v") and subject not in ("Wealth Wallet v1", "Wealth Wallet v2"):
                raise HTTPException(422, "Unsupported wallet version")
            if not set(SHEETS).intersection(book.sheetnames):
                raise HTTPException(422, "Workbook has no recognized import sheets")
            result = []
            if "Metadata" in book and book["Metadata"]["A2"].value != 2:
                raise HTTPException(422, "Unsupported wallet version")
            for name in (*SHEETS, templates.SHEET):
                if name in book.sheetnames:
                    sheet = book[name]
                    sheet.reset_dimensions()

                    def clean_rows():
                        for row in sheet.iter_rows():
                            for cell in row:
                                if cell.data_type in ("f", "e"):
                                    raise HTTPException(422, f"{name}: row {cell.row} column {cell.coordinate}: "
                                                             "use values instead of formulas or error cells")
                            yield [cell.value for cell in row]

                    rows = clean_rows()
                    header = next(rows, [])
                    if name == templates.SHEET:
                        if header[:4] != ["id", "part", "parts", "config_json"]:
                            raise HTTPException(422, "Invalid template header")
                        chunks = []
                        for number, row in enumerate(rows, 2):
                            key, part, total, chunk = row[:4]
                            if not chunks:
                                first, size = key, total
                            if (key != first or total != size or part != len(chunks)+1
                                    or not isinstance(chunk, str) or number > 5001):
                                raise HTTPException(422, f"{name} row {number}: invalid config_json")
                            chunks.append(chunk)
                            if part == total:
                                item = json.loads("".join(chunks))
                                if item["id"] != first:
                                    raise HTTPException(422, f"{name} row {number}: invalid id")
                                result.append((name, number, item))
                                chunks = []
                        if chunks:
                            raise HTTPException(422, "Incomplete template config_json")
                        continue
                    legacy_mapping = mapping.get(SNAPSHOTS) and matches_required_columns(SNAPSHOTS, header, mapping)
                    if name == SNAPSHOTS and header and table_value(header[0]).lower() in DATE_HEADERS and not legacy_mapping:
                        definitions = [row for sheet_name, _, row in result if sheet_name == "Accounts"]
                        columns = account_columns([row for row in definitions if "name" in row and "account_key" in row])
                        result.extend(snapshot_table_rows(chain([header], rows), columns if definitions else None))
                    else:
                        def limited_rows():
                            for row in chain([header], rows):
                                if len(row) > 128:
                                    raise HTTPException(422, f"{name}: too many columns")
                                yield row

                        result.extend(worksheet_rows(name, limited_rows(), mapping))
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


def import_entries(db, user, rows, *, preview: bool, ledger_id: int | None = None):
    counts = {name: {"created": 0, "existing": 0} for name in SHEETS}
    problems = []
    ledgers = {}
    accounts = {}
    workbook_currencies = {}
    account_definitions = {}
    account_matches = {}
    account_name_counts = Counter(
        (str(row.get("ledger_key", "")), str(row.get("name", "")).strip())
        for sheet, _, row in rows if sheet == "Accounts"
    )
    target_ledger = None
    target_accounts = defaultdict(list)
    used_target_accounts = set()
    if any("account_column" in row and "account_key" not in row for _, _, row in rows):
        if ledger_id is None:
            raise HTTPException(422, "Choose a ledger for the snapshot table")
        target_ledger, _ = ledger_access(db, user, ledger_id, roles=WRITERS)
        for account in db.scalars(select(Account).where(Account.ledger_id == target_ledger.id)):
            target_accounts[account.name].append(account.id)

    def lookup(mapping, data, key, optional=False):
        value = data.pop(key, None)
        if value is None and optional:
            return None
        if value is None or str(value) not in mapping:
            raise HTTPException(422, f"Provide the referenced {key} in its definition sheet")
        return mapping[str(value)]

    stored = templates.load(db, user)
    for sheet, number, raw in rows:
        data = dict(raw)
        key = None
        mapping = None
        column = data.pop("account_column", None)
        standalone_cell = column is not None and "account_key" not in data
        new_account = None
        try:
            with db.begin_nested():
                if sheet == templates.SHEET:
                    counts.setdefault(sheet, {"created": 0, "existing": 0})
                    query = data.get("query")
                    if not isinstance(query, dict) or not isinstance(query.get("ledgerIds"), list):
                        raise HTTPException(422, "Invalid template query")
                    query = dict(query)
                    query["ledgerIds"] = [lookup(ledgers, {"ledger_key": k}, "ledger_key") for k in query["ledgerIds"]]
                    if "accountId" in query:
                        query["accountId"] = lookup(accounts, {"account_key": query["accountId"]}, "account_key")
                    data["query"] = query
                    if isinstance(data.get("workspace"), dict) and isinstance(data["workspace"].get("charts"), list):
                        templates.map_styles(data, ledgers.get, accounts.get)
                    existing = data in stored["items"]
                    if not existing:
                        body = templates.Collection(revision=stored["revision"], items=[*stored["items"], data])
                        stored = templates.save(db, user, body)
                elif sheet == "Ledgers":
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
                    ledger_key = str(data.get("ledger_key", ""))
                    account_ledger_id = lookup(ledgers, data, "ledger_key")
                    legacy_type = data.pop("balance_type", None)
                    if legacy_type not in (None, "ASSET", "LIABILITY"):
                        raise HTTPException(422, "Invalid legacy balance type")
                    item = AccountData(**data)
                    match_key = (account_ledger_id, item.name)
                    if match_key not in account_matches:
                        account_matches[match_key] = list(db.scalars(select(Account).where(
                            Account.ledger_id == account_ledger_id, Account.name == item.name,
                        )))
                    matches = account_matches[match_key]
                    existing = None
                    if matches:
                        if len(matches) == 1 and account_name_counts[ledger_key, item.name] == 1:
                            existing = matches[0]
                        else:
                            existing = next((candidate for candidate in matches if key == f"A{candidate.id}"), None)
                        if existing is None or existing.id in account_definitions:
                            raise HTTPException(409, "Ambiguous account name in the selected ledger")
                    row = existing or add_account(db, user, account_ledger_id, item)
                elif sheet == SNAPSHOTS:
                    if standalone_cell:
                        matches = target_accounts[column]
                        if len(matches) > 1:
                            raise HTTPException(409, "Ambiguous account name in the selected ledger")
                        if matches:
                            account_id = matches[0]
                        else:
                            new_account = add_account(db, user, target_ledger.id, AccountData(name=column))
                            account_id = new_account.id
                        data.setdefault("currency", target_ledger.base_currency)
                    else:
                        account_id = lookup(accounts, data, "account_key")
                        account_currency, workbook_currency, legacy_type = account_definitions[account_id]
                        if account_currency is not None:
                            data.setdefault("currency", account_currency)
                        elif column is not None:
                            data.setdefault("currency", workbook_currency)
                    item = SnapshotData(account_id=account_id, **data)
                    if not standalone_cell and legacy_type == "LIABILITY" and item.balance > 0:
                        item.balance = -item.balance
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
                    record_ledger_id = lookup(ledgers, data, "ledger_key")
                    account_id = lookup(accounts, data, "account_key", optional=True)
                    fields = record_fields(db, user, RecordData(ledger_id=record_ledger_id, account_id=account_id, **data))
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
            if sheet == "Ledgers":
                workbook_currencies[row.id] = item.base_currency
            if sheet == "Accounts":
                account_definitions[row.id] = (item.currency, workbook_currencies[account_ledger_id], legacy_type)
            if new_account is not None:
                target_accounts[column].append(new_account.id)
            if standalone_cell and account_id not in used_target_accounts:
                used_target_accounts.add(account_id)
                counts["Accounts"]["created" if new_account is not None else "existing"] += 1
            counts[sheet]["existing" if existing else "created"] += 1
        except ValidationError as error:
            problems.append({"sheet": sheet, "row": number, "message": "; ".join(
                f"{'.'.join(map(str, issue['loc']))}: {issue['msg']}" for issue in error.errors(include_input=False)
            )})
        except (HTTPException, IntegrityError) as error:
            problems.append({"sheet": sheet, "row": number,
                             "message": str(error.detail) if isinstance(error, HTTPException) else "Database constraint violation"})
        else:
            continue
        if column is None and problems[-1]["message"].startswith(("Amount exceeds ", "Enter a nonnegative amount")):
            column = {SNAPSHOTS: "balance", "Financial Records": "amount"}.get(sheet)
        if column is not None:
            problems[-1]["column"] = column
        if len(problems) >= 100:
            break
    if preview or problems:
        db.rollback()
    else:
        db.commit()
    return {"preview": preview, "saved": not preview and not problems, "counts": counts, "errors": problems[:100]}


def workbook_definitions(ledgers, accounts):
    return {
        "Ledgers": [{"ledger_key": f"L{row.id}", **{k: getattr(row, k) for k in LedgerData.model_fields}}
                    for row, _ in ledgers],
        "Accounts": [{"account_key": f"A{row.id}", "ledger_key": f"L{row.ledger_id}",
                      **{k: getattr(row, k) for k in AccountData.model_fields}} for row in accounts],
    }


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
        **workbook_definitions(ledgers, accounts),
        SNAPSHOTS: [{"account_key": f"A{row.account_id}", **money_values(row)} for row in snapshots],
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
