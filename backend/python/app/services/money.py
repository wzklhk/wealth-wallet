from decimal import Decimal, localcontext

from ..numeric import CALC
from ..currencies import PRECISION
from fastapi import HTTPException


def as_minor(amount: Decimal, code: str) -> int:
    with localcontext(CALC):
        scaled = amount.scaleb(PRECISION[code])
        if scaled != scaled.to_integral_value() or abs(scaled) > 2**63 - 1:
            raise HTTPException(422, f"Amount exceeds {code} precision or storage range")
        return int(scaled)


def as_major(amount: int, code: str) -> Decimal:
    return Decimal(amount).scaleb(-PRECISION[code])


def quantize(value: Decimal, code: str) -> Decimal:
    with localcontext(CALC) as arithmetic:
        arithmetic.prec = max(CALC.prec, value.adjusted() + 10)
        return value.quantize(Decimal(1).scaleb(-PRECISION[code]))


def decimal_text(value: Decimal) -> str:
    return format(value.copy_abs() if value.is_zero() else value, "f")
