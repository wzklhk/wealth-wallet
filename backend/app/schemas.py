from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from babel.core import get_global
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, field_validator

from .config import DEFAULT_CURRENCY, DEFAULT_LANGUAGE

CURRENCIES = frozenset(get_global("all_currencies")) - {"XXX"}


def validate_currency(value: str) -> str:
    code = value.upper()
    if code not in CURRENCIES:
        raise ValueError("Unsupported ISO 4217 currency")
    return code


Currency = Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=3),
                     AfterValidator(validate_currency)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)]
Description = Annotated[str, StringConstraints(max_length=2000)]
Password = Annotated[str, StringConstraints(min_length=10, max_length=128)]
Amount = Annotated[Decimal, Field(max_digits=19, decimal_places=6, allow_inf_nan=False)]
Rate = Annotated[Decimal, Field(gt=0, max_digits=30, decimal_places=16, allow_inf_nan=False)]
Role = Literal["OWNER", "EDITOR", "VIEWER"]
Language = Literal["zh-CN", "en"]
BalanceType = Literal["ASSET", "LIABILITY"]
RecordType = Literal["INCOME", "EXPENSE", "INVESTMENT_GAIN", "INVESTMENT_LOSS",
                     "TRANSFER_IN", "TRANSFER_OUT", "ADJUSTMENT"]
Color = Annotated[str, StringConstraints(pattern=r"^(#[0-9a-fA-F]{6})?$")]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", validate_default=True)


class Credentials(Input):
    username: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[a-zA-Z0-9_.-]{3,64}$")]
    password: Annotated[str, StringConstraints(min_length=1, max_length=128)]

    @field_validator("username")
    @classmethod
    def normalize_username(cls, value: str) -> str:
        return value.lower()


class Profile(Input):
    display_name: Name
    base_currency: Currency = DEFAULT_CURRENCY
    language: Language = DEFAULT_LANGUAGE


class LanguagePreference(Input):
    language: Language


class NewUser(Profile, Credentials):
    password: Password


class Setup(NewUser):
    setup_token: Annotated[str, StringConstraints(max_length=256)] = ""


class PasswordChange(Input):
    current_password: Annotated[str, StringConstraints(min_length=1, max_length=128)]
    new_password: Password


class LedgerData(Input):
    name: Name
    type: ShortText = ""
    description: Description = ""
    base_currency: Currency = "CNY"
    icon: ShortText = ""
    color: Color = "#5b48e6"


class MemberData(Input):
    role: Role


class LedgerPreferences(Input):
    include_in_total: bool
    is_hidden: bool = False
    sort_order: int = Field(default=0, ge=-32768, le=32767)


class AccountData(Input):
    name: Name
    type: ShortText = ""
    balance_type: BalanceType = "ASSET"
    institution: ShortText = ""
    description: Description = ""
    icon: ShortText = ""
    color: Color = ""
    sort_order: int = Field(default=0, ge=-32768, le=32767)
    is_investable: bool = False
    opened_on: date | None = None


class NewAccount(AccountData):
    ledger_id: int = Field(gt=0)


class Archive(Input):
    confirm_nonzero: bool = False


class SnapshotData(Input):
    account_id: int = Field(gt=0)
    snapshot_date: date
    balance: Amount = Field(ge=0)
    currency: Currency
    notes: Description = ""


class SnapshotBatch(Input):
    items: list[SnapshotData] = Field(min_length=1, max_length=500)
    confirm_changes: bool = False


class RateQuote(Input):
    base_currency: Currency
    quote_currency: Currency
    rate: Rate
    rate_date: date
    source: Name


class RateData(RateQuote):
    correct_id: int | None = Field(default=None, gt=0)
    confirm_history_change: bool = False


class RecordData(Input):
    ledger_id: int = Field(gt=0)
    account_id: int | None = Field(default=None, gt=0)
    record_date: date
    record_type: RecordType
    category: ShortText = ""
    amount: Amount
    currency: Currency
    granularity: Literal["TRANSACTION", "MONTHLY"] = "MONTHLY"
    description: Description = ""
