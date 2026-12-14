import json
from decimal import Decimal, DivisionByZero, localcontext
from io import BytesIO

import pytest
from fastapi import HTTPException
from openpyxl import Workbook

from app.config import ROOT
from app.numeric import CALC, NORMALIZATIONS, validate
from app.services.money import as_major, as_minor, decimal_text, quantize
from app.services.workbooks import uploaded_rows

CASES = json.loads((ROOT / "shared/tests/numeric-cases.json").read_text(encoding="utf-8"))


def test_decimal_arithmetic():
    with localcontext(CALC):
        a, b, c = map(Decimal, ("0.1", "0.2", "0.3"))
        assert a + b == c and c - a == b and a * 3 == c and c / a == 3
        assert sum([Decimal("0.01")] * 10000) == 100
        assert decimal_text(Decimal(1) / 3) == "0." + "3" * 384
        assert quantize(Decimal("1.005"), "CNY") == 1
        assert quantize(Decimal("-1.015"), "CNY") == Decimal("-1.02")
        assert c + (-c) == 0
        assert Decimal("9999999999999.99") + Decimal("0.01") == 10000000000000
        with pytest.raises(DivisionByZero):
            _ = a / 0


def test_shared_cases():
    for value, code, units, expected in CASES["amounts"]:
        saved = as_minor(validate(value, "amount"), code)
        assert str(saved) == units
        assert decimal_text(as_major(saved, code)) == expected
    for value in CASES["invalid"]:
        with pytest.raises(ValueError):
            validate(value, "amount")
    for value, expected in CASES["rates"]:
        assert decimal_text(validate(value, "rate")) == expected
    for value in CASES["invalidRates"]:
        with pytest.raises(ValueError):
            validate(value, "rate")
    with pytest.raises(HTTPException):
        as_minor(Decimal("1.001"), "CNY")
    with pytest.raises(HTTPException):
        as_minor(Decimal("9223372036854775808"), "JPY")
    assert NORMALIZATIONS["amount"] > 0


def test_numeric_excel_cells():
    book = Workbook()
    sheet = book.active
    sheet.title = "Account Snapshots"
    sheet.append(["Date", "Cash", "Debt"])
    sheet.append(["2025-01-01", 3704.099999999999, "3704.099999999999"])
    stream = BytesIO()
    book.save(stream)
    first, second = uploaded_rows(stream.getvalue(), "test.xlsx", {})
    assert validate(first[2]["balance"], "amount") == Decimal("3704.1")
    with pytest.raises(ValueError):
        validate(second[2]["balance"], "amount")
