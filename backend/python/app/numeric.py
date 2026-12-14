"""Shared decimal contract. Keep JSON number tokens distinct from user text."""
import json
import re
from collections import Counter
from decimal import Context, Decimal, InvalidOperation, localcontext

from .config import ROOT

POLICY = json.loads((ROOT / "shared/domain/numeric.json").read_text(encoding="utf-8"))
CALC = Context(prec=POLICY["precision"], rounding=POLICY["rounding"])
FX = Context(prec=POLICY["fxPrecision"], rounding=POLICY["rounding"])
RATIO = Decimal(1).scaleb(-POLICY["ratioPlaces"])
SHARE = Decimal(1).scaleb(-POLICY["sharePlaces"])
NORMALIZATIONS = Counter()
_LITERAL = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?")


class NumberToken(str):
    """An unquoted JSON decimal, kept verbatim until financial field validation."""


def validate(value, kind):
    external = isinstance(value, (float, NumberToken))
    text = str(value).strip()
    if len(text) > 100 or not _LITERAL.fullmatch(text):
        raise ValueError("Input should be a valid decimal")
    try:
        raw = Decimal(text)
    except InvalidOperation as exc:
        raise ValueError("Input should be a valid decimal") from exc
    rule = POLICY[kind]
    whole, places = rule["whole"], rule["places"]
    if not raw.is_finite() or (raw and abs(raw.adjusted()) > 10000):
        raise ValueError("Input should be a valid decimal")
    with localcontext(CALC):
        n = raw.normalize() if raw else Decimal(0)
        if n.adjusted() >= whole:
            raise ValueError(f"Decimal input should have no more than {whole} digits before the decimal point")
        tail = POLICY["tail"]
        if (external and n.as_tuple().exponent < -places and
                tail["digits"] < len(n.as_tuple().digits) <= tail["maxDigits"]):
            with localcontext() as ctx:
                ctx.prec = tail["digits"]
                candidate = n.normalize()
            limit = min(Decimal(tail["absolute"]), abs(n) * Decimal(tail["relative"]), Decimal(1).scaleb(-places) / 2)
            if (candidate.adjusted() < whole and candidate.as_tuple().exponent >= -places
                    and abs(n - candidate) <= limit):
                NORMALIZATIONS[kind] += 1
                n = candidate
        if n.as_tuple().exponent < -places:
            raise ValueError(f"Decimal input should have no more than {places} decimal places")
        if kind == "rate" and n <= 0:
            raise ValueError("Input should be greater than 0")
        return Decimal(format(n, "f"))
