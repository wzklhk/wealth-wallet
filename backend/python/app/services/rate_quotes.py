import json
from datetime import date
from decimal import InvalidOperation
from http.client import HTTPException as HTTPClientError
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from fastapi import HTTPException

from ..numeric import NumberToken
from ..schemas import RateQuote

FRANKFURTER = "https://api.frankfurter.dev/v2/rate"
MAX_QUOTE_BYTES = 8192


def fetch_reference_rate(base: str, quote: str, day: date) -> RateQuote:
    request = Request(f"{FRANKFURTER}/{base}/{quote}?date={day.isoformat()}",
                      headers={"Accept": "application/json"})
    try:
        with urlopen(request, timeout=5) as response:
            body = response.read(MAX_QUOTE_BYTES + 1)
    except HTTPError as error:
        error.close()
        if error.code in (404, 422):
            raise HTTPException(404, "No reference rate available for this currency pair and date") from error
        raise HTTPException(502, "Could not reach the reference rate provider") from error
    except (OSError, HTTPClientError) as error:
        raise HTTPException(502, "Could not reach the reference rate provider") from error

    if len(body) > MAX_QUOTE_BYTES:
        raise HTTPException(502, "The reference rate provider returned an invalid quote")
    try:
        data = json.loads(body, parse_float=NumberToken)
        result = RateQuote(base_currency=data["base"], quote_currency=data["quote"], rate_date=data["date"],
                           rate=data["rate"], source="Frankfurter")
    except (InvalidOperation, KeyError, TypeError, ValueError) as error:
        raise HTTPException(502, "The reference rate provider returned an invalid quote") from error
    if (result.base_currency, result.quote_currency) != (base, quote) or result.rate_date > day:
        raise HTTPException(502, "The reference rate provider returned an invalid quote")
    return result
