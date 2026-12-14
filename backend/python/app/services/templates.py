import json
from datetime import date, datetime
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import text

from ..models import Account
from ..security import ledger_access

SHEET = "FinancialAnalysisTemplates"
LIMITS = {"days": 1841, "weeks": 263, "months": 60, "quarters": 20, "years": 5}


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Rule(Strict):
    unit: str
    count: int


class Query(Strict):
    period: Literal["recent", "custom", 6, 12, 36]
    recent: Rule | None = None
    day: str | None = None
    start: str | None = None
    granularity: Literal["day", "week", "month", "quarter", "year"]
    ledgerIds: list[int]
    accountId: int | None = None
    ledgerType: str
    accountType: str
    currency: str

    @model_validator(mode="after")
    def check_range(self):
        if self.period == "custom":
            span = (date.fromisoformat(self.day or "") - date.fromisoformat(self.start or "")).days
            if not 0 <= span <= 1840 or self.recent:
                raise ValueError("Invalid absolute range")
        elif self.day or self.start or (self.period == "recent") != bool(self.recent):
            raise ValueError("Invalid relative range")
        if self.recent and not 1 <= self.recent.count <= LIMITS.get(self.recent.unit, 0):
            raise ValueError("Invalid duration")
        return self


class Chart(Strict):
    id: int = Field(gt=0)
    title: str = Field(max_length=80)
    type: Literal["bar", "line", "pie", "area", "share", "treemap"]
    metric: Literal["balance", "ledgers", "cash", "assets"]
    dimension: Literal["account_type", "ledger", "ledger_type", "account", "currency", "institution", "investable"]
    indicators: list[Literal["assets", "liabilities", "net_worth", "recorded_income", "recorded_expense"]]
    showLegend: bool


class Workspace(Strict):
    charts: list[Chart]
    layout: Literal[1, 2, 3]


class Template(Strict):
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    name: str = Field(min_length=1, max_length=80)
    description: str
    schema_version: Literal[1]
    created_at: str
    updated_at: str
    query: Query
    workspace: Workspace

    @model_validator(mode="after")
    def timestamps(self):
        for value in (self.created_at, self.updated_at):
            if not value.endswith("Z") or datetime.fromisoformat(value).tzinfo is None:
                raise ValueError("Expected UTC template timestamp")
        return self


class Collection(Strict):
    revision: int = Field(ge=0)
    items: list[Template] = Field(max_length=5000)

    @model_validator(mode="after")
    def unique(self):
        names = {item.name.strip().lower() for item in self.items}
        if "" in names or len(names) != len(self.items) or len({t.id for t in self.items}) != len(names):
            raise ValueError("Duplicate or empty analysis template")
        if len(self.model_dump_json().encode("utf-16-le")) > 3000000:
            raise ValueError("Templates too large")
        return self


def load(db, user):
    raw = db.scalar(text("SELECT analysis_json FROM users WHERE id=:id"), {"id": user.id})
    return json.loads(raw) if raw else {"revision": 0, "items": []}


def save(db, user, body):
    if load(db, user)["revision"] != body.revision:
        raise HTTPException(409, "Templates changed. Reload before saving.")
    for item in body.items:
        for key in item.query.ledgerIds:
            ledger_access(db, user, key)
        if item.query.accountId is not None:
            account = db.get(Account, item.query.accountId)
            if not account:
                raise HTTPException(422, "Missing template account")
            ledger_access(db, user, account.ledger_id)
    body.revision += 1
    db.execute(text("UPDATE users SET analysis_json=:value WHERE id=:id"),
               {"value": body.model_dump_json(exclude_none=True), "id": user.id})
    return body.model_dump(exclude_none=True)
