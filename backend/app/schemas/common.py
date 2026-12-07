from decimal import Decimal
from enum import StrEnum
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field, StringConstraints, WithJsonSchema,
)

from backend.app.db.types import SQLITE_INTEGER_MAX, to_minor_units


Identifier = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
Reference = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]
IdempotencyKey = Annotated[str, StringConstraints(min_length=1, max_length=128, pattern=r"^[!-~]+$")]
Quantity = Annotated[int, Field(strict=True, gt=0, le=SQLITE_INTEGER_MAX)]


def _require_exact_input(value: object) -> object:
    if isinstance(value, (Decimal, str)) or type(value) is int:
        return value
    raise ValueError("Use a decimal string, Decimal, or whole major-unit integer.")


def _validate_cents(value: Decimal) -> Decimal:
    to_minor_units(value)
    return value


PositiveMoney = Annotated[
    Decimal,
    BeforeValidator(_require_exact_input),
    Field(gt=0),
    AfterValidator(_validate_cents),
    WithJsonSchema(
        {
            "description": "Positive major-unit amount in whole cents. Pass fractions as decimal strings.",
            "anyOf": [{"type": "string"}, {"type": "integer", "minimum": 1}],
        },
        mode="validation",
    ),
]


class ToolInput(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, revalidate_instances="always")


class ErrorCode(StrEnum):
    INVALID_INPUT = "INVALID_INPUT"
    CUSTOMER_NOT_FOUND = "CUSTOMER_NOT_FOUND"
    ORDER_NOT_FOUND = "ORDER_NOT_FOUND"
    PRODUCT_NOT_FOUND = "PRODUCT_NOT_FOUND"
    WAREHOUSE_NOT_FOUND = "WAREHOUSE_NOT_FOUND"
    INSUFFICIENT_STOCK = "INSUFFICIENT_STOCK"
    INSUFFICIENT_RESERVED_STOCK = "INSUFFICIENT_RESERVED_STOCK"
    STOCK_CAPACITY_EXCEEDED = "STOCK_CAPACITY_EXCEEDED"
    PAYMENT_NOT_FOUND = "PAYMENT_NOT_FOUND"
    PAYMENT_NOT_REFUNDABLE = "PAYMENT_NOT_REFUNDABLE"
    REFUND_EXCEEDS_BALANCE = "REFUND_EXCEEDS_BALANCE"
    IDEMPOTENCY_CONFLICT = "IDEMPOTENCY_CONFLICT"
    ORDER_NOT_ELIGIBLE = "ORDER_NOT_ELIGIBLE"
    ORDER_ITEM_NOT_FOUND = "ORDER_ITEM_NOT_FOUND"
    REPLACEMENT_QUANTITY_EXCEEDED = "REPLACEMENT_QUANTITY_EXCEEDED"
    OUT_OF_STOCK = "OUT_OF_STOCK"
    DATABASE_BUSY = "DATABASE_BUSY"
    DATABASE_ERROR = "DATABASE_ERROR"
    INTERNAL_ERROR = "INTERNAL_ERROR"


class ToolError(BaseModel):
    code: ErrorCode
    message: str
    retryable: bool = False


class OperationData(BaseModel):
    operation_id: UUID
    replayed: bool = False


class ToolSuccess[DataT: BaseModel](BaseModel):
    success: Literal[True] = True
    data: DataT


class ToolFailure(BaseModel):
    success: Literal[False] = False
    error: ToolError
