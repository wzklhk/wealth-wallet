from collections import Counter
from datetime import date, datetime

from fastapi import HTTPException

SHEET = "Account Snapshots"
DATE_LABELS = {"zh-CN": "时间", "en": "Date"}
DATE_HEADERS = {label.lower() for label in DATE_LABELS.values()} | {"日期"}
MAX_SNAPSHOTS = 5000


def account_columns(accounts):
    """Map visible headers to workbook keys, qualifying only duplicate account names."""
    names = Counter(str(row["name"]).strip() for row in accounts)
    taken = set(names)
    columns = {}
    for row in accounts:
        name = str(row["name"]).strip()
        key = str(row["account_key"]).strip()
        label = name
        if names[name] > 1:
            suffix = f" [{key}]"
            label += suffix
            while label in taken:
                label += suffix
            taken.add(label)
        columns[label] = key
    return columns


def snapshot_table(data, *, language: str):
    accounts = data.get("Accounts", [])
    columns = account_columns(accounts)
    ledgers = {row["ledger_key"]: row["base_currency"] for row in data.get("Ledgers", []) if "base_currency" in row}
    currencies = {row["account_key"]: row.get("currency") or ledgers.get(row["ledger_key"]) for row in accounts}
    dates = {}
    for row in data.get(SHEET, []):
        key = row["account_key"]
        value = str(row["balance"])
        if row.get("currency") and row["currency"] != currencies[key]:
            value += f" {row['currency']}"
        if row.get("notes"):
            value += f"\n{row['notes']}"
        dates.setdefault(row["snapshot_date"], {})[key] = value
    yield [DATE_LABELS.get(language, DATE_LABELS["zh-CN"]), *columns]
    for day, balances in sorted(dates.items()):
        yield [day, *(balances.get(key) for key in columns.values())]


def table_value(value):
    return "" if value is None else str(value).strip()


def snapshot_table_rows(rows, columns=None):
    header = [table_value(value) for value in next(rows)]
    while header and not header[-1]:
        header.pop()
    names = header[1:]
    if "" in names:
        raise HTTPException(422, f"{SHEET}: every balance column needs an account name")
    if len(names) != len(set(names)):
        raise HTTPException(422, f"{SHEET}: duplicate account columns")
    if columns is not None:
        for name in names:
            if name not in columns:
                raise HTTPException(422, f"{SHEET}: account column {name} is missing from Accounts")

    seen_days = set()
    count = 0
    for number, row in enumerate(rows, 2):
        if number > 5001:
            raise HTTPException(422, f"{SHEET}: maximum 5000 rows")
        if any(table_value(value) for value in row[len(header):]):
            raise HTTPException(422, f"{SHEET}: row {number} has a balance without an account column")
        balances = [(name, value) for name, value in zip(names, row[1:]) if table_value(value)]
        if not balances:
            continue
        value = row[0]
        try:
            if isinstance(value, datetime):
                day = value.date()
            elif isinstance(value, date):
                day = value
            else:
                value = table_value(value)
                day = datetime.strptime(value, "%Y/%m/%d").date() if "/" in value else date.fromisoformat(value)
        except ValueError as error:
            raise HTTPException(422, f"{SHEET}: invalid date on row {number}") from error
        if day in seen_days:
            raise HTTPException(422, f"{SHEET}: duplicate date on row {number}")
        seen_days.add(day)

        count += len(balances)
        if count > MAX_SNAPSHOTS:
            raise HTTPException(422, f"{SHEET}: maximum {MAX_SNAPSHOTS} balances")
        for name, value in balances:
            amount, _, notes = str(value).partition("\n")
            parts = amount.split(maxsplit=1)
            data = {"snapshot_date": day, "account_column": name, "balance": value if isinstance(value, float) else (parts[0] if parts else ""),
                    "notes": notes}
            if len(parts) == 2:
                data["currency"] = parts[1]
            if columns is not None:
                data["account_key"] = columns[name]
            yield SHEET, number, data
