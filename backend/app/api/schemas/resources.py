"""Enterprise read contracts: legacy JSON numbers plus canonical exact strings."""

from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints

from backend.app.models.enums import OrderStatus, PaymentStatus, RefundStatus

ExactMoney = Annotated[
    str,
    StringConstraints(pattern=r"^(0|[1-9][0-9]*)\.[0-9]{2}$"),
    Field(description="Canonical exact nonnegative major-unit amount, fixed to two decimal places. Currency unspecified."),
]
LegacyMoney = Annotated[float, Field(description="Legacy JSON number for compatibility; use the corresponding _exact string for financial values.")]


class ResourceOrderItem(BaseModel):
    id: UUID
    product_id: UUID
    sku: str
    name: str
    quantity: int
    unit_price: LegacyMoney
    unit_price_exact: ExactMoney
    subtotal: LegacyMoney
    subtotal_exact: ExactMoney


class ResourceOrder(BaseModel):
    id: UUID
    order_number: str
    customer_id: UUID
    status: OrderStatus
    total_amount: LegacyMoney
    total_amount_exact: ExactMoney
    created_at: datetime
    updated_at: datetime
    items: list[ResourceOrderItem]


class ResourcePayment(BaseModel):
    id: UUID
    order_id: UUID
    order_number: str
    amount: LegacyMoney
    amount_exact: ExactMoney
    status: PaymentStatus
    payment_reference: str
    created_at: datetime


class ResourceRefund(BaseModel):
    id: UUID
    payment_id: UUID
    order_id: UUID
    amount: LegacyMoney
    amount_exact: ExactMoney
    status: RefundStatus
    refund_reference: str
    reason: str
    created_at: datetime


class ResourceProduct(BaseModel):
    id: UUID
    sku: str
    name: str
    description: str | None
    unit_price: LegacyMoney
    unit_price_exact: ExactMoney
    is_active: bool
