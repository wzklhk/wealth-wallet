from decimal import Decimal, localcontext

from ..currencies import PRECISION
from fastapi import HTTPException


def as_minor(amount: Decimal, code: str) -> int:
    with localcontext() as arithmetic:
        arithmetic.prec = 60
        scaled = amount.scaleb(PRECISION[code])
        if scaled != scaled.to_integral_value() or abs(scaled) > 2**63 - 1:
            raise HTTPException(422, f"Amount exceeds {code} precision or storage range")
        return int(scaled)


def as_major(amount: int, code: str) -> Decimal:
    return Decimal(amount).scaleb(-PRECISION[code])


def quantize(value: Decimal, code: str) -> Decimal:
    with localcontext() as arithmetic:
        arithmetic.prec = max(64, value.adjusted() + 10)
        return value.quantize(Decimal(1).scaleb(-PRECISION[code]))


def decimal_text(value: Decimal) -> str:
    return format(value, "f")
