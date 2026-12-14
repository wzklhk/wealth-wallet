import json

from fastapi import Request
from fastapi.routing import APIRoute

from ..numeric import NumberToken


def financial_fields(item):
    for key, value in item.items():
        if isinstance(value, NumberToken) and key not in ("balance", "amount", "rate"):
            item[key] = float(value)
    return item


class DecimalRequest(Request):
    async def json(self):
        # FastAPI normally decodes the body into floats before Pydantic sees it.
        if not hasattr(self, "_json"):
            self._json = json.loads(await self.body(), parse_float=NumberToken, object_hook=financial_fields)
        return self._json


class DecimalRoute(APIRoute):
    def get_route_handler(self):
        handle = super().get_route_handler()

        async def exact_body(request: Request):
            return await handle(DecimalRequest(request.scope, request.receive))

        return exact_body
