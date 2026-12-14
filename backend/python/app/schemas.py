from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from .currencies import PRECISION
from .numeric import POLICY, validate
from pydantic import AfterValidator, BeforeValidator, BaseModel, ConfigDict, Field, StringConstraints, field_validator

from .config import DEFAULT_CURRENCY, DEFAULT_LANGUAGE

CURRENCIES = frozenset(PRECISION)
PASSWORD_MIN_LENGTH = 8
PASSWORD_MAX_LENGTH = 128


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
Password = Annotated[str, StringConstraints(min_length=PASSWORD_MIN_LENGTH, max_length=PASSWORD_MAX_LENGTH)]
ExistingPassword = Annotated[str, StringConstraints(min_length=1, max_length=PASSWORD_MAX_LENGTH)]
Amount = Annotated[Decimal, Field(max_digits=sum(POLICY["amount"].values()),
                                  decimal_places=POLICY["amount"]["places"], allow_inf_nan=False),
                   BeforeValidator(lambda value: validate(value, "amount"))]
Rate = Annotated[Decimal, Field(gt=0, max_digits=sum(POLICY["rate"].values()),
                                decimal_places=POLICY["rate"]["places"], allow_inf_nan=False),
                 BeforeValidator(lambda value: validate(value, "rate"))]
Role = Literal["OWNER", "EDITOR", "VIEWER"]
Language = Literal["zh-CN", "en"]
RecordType = Literal["INCOME", "EXPENSE", "INVESTMENT_GAIN", "INVESTMENT_LOSS",
                     "TRANSFER_IN", "TRANSFER_OUT", "ADJUSTMENT"]
Color = Annotated[str, StringConstraints(pattern=r"^(#[0-9a-fA-F]{6})?$")]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", validate_default=True)


class Credentials(Input):
    username: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[a-zA-Z0-9_.-]{3,64}$")]
    password: ExistingPassword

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


class LedgerGrant(Input):
    ledger_id: int = Field(gt=0)
    role: Role


class LedgerAccessData(Input):
    ledger_access: list[LedgerGrant]

    @field_validator("ledger_access")
    @classmethod
    def unique_ledgers(cls, grants: list[LedgerGrant]) -> list[LedgerGrant]:
        if len(grants) != len({grant.ledger_id for grant in grants}):
            raise ValueError("Each ledger can have only one role")
        return grants


class NewUser(Profile, Credentials, LedgerAccessData):
    password: Password
    ledger_access: list[LedgerGrant] = Field(default_factory=list)


class PasswordChange(Input):
    current_password: ExistingPassword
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
    currency: Currency | None = None
    type: ShortText = ""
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
    balance: Amount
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
