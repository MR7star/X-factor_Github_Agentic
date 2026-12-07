from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import BaseModel, StringConstraints, model_validator

from backend.app.models.enums import OrderStatus, PaymentStatus, RefundStatus
from backend.app.schemas.common import IdempotencyKey, Identifier, OperationData, PositiveMoney, Quantity, Reference, ToolInput


class CustomerLookup(ToolInput):
    customer_id: UUID | None = None
    email: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[^\s@]+@[^\s@]+$", max_length=320)] | None = None

    @model_validator(mode="after")
    def require_identifier(self) -> Self:
        if (self.customer_id is None) == (self.email is None):
            raise ValueError("Supply one customer identifier.")
        return self


class OrderLookup(ToolInput):
    order_id: UUID | None = None
    order_number: Identifier | None = None

    @model_validator(mode="after")
    def require_identifier(self) -> Self:
        if (self.order_id is None) == (self.order_number is None):
            raise ValueError("Supply one order identifier.")
        return self


class InventoryLookup(ToolInput):
    product_id: UUID | None = None
    sku: Identifier | None = None
    warehouse_id: UUID | None = None

    @model_validator(mode="after")
    def require_identifier(self) -> Self:
        if (self.product_id is None) == (self.sku is None):
            raise ValueError("Supply one product identifier.")
        return self


class ChangeInventoryInput(InventoryLookup):
    quantity: Quantity


class PaymentLookup(ToolInput):
    payment_id: UUID | None = None
    payment_reference: Reference | None = None

    @model_validator(mode="after")
    def require_identifier(self) -> Self:
        if (self.payment_id is None) == (self.payment_reference is None):
            raise ValueError("Supply one payment identifier.")
        return self


class RefundInput(PaymentLookup):
    amount: PositiveMoney
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
    idempotency_key: IdempotencyKey


class ReplacementInput(OrderLookup):
    order_item_id: UUID
    quantity: Quantity
    idempotency_key: IdempotencyKey


class CustomerDetails(BaseModel):
    customer_id: UUID
    name: str
    created_at: datetime
    updated_at: datetime


class OrderSummary(BaseModel):
    order_id: UUID
    order_number: str
    customer_id: UUID
    status: OrderStatus
    total_amount: Decimal
    created_at: datetime
    updated_at: datetime


class CustomerOrders(BaseModel):
    customer_id: UUID
    orders: list[OrderSummary]


class OrderedProduct(BaseModel):
    order_item_id: UUID
    product_id: UUID
    sku: str
    name: str
    quantity: int
    unit_price: Decimal
    subtotal: Decimal


class OrderDetails(OrderSummary):
    items: list[OrderedProduct]


class WarehouseStock(BaseModel):
    warehouse_id: UUID
    warehouse_name: str
    quantity_available: int
    quantity_reserved: int


class InventorySnapshot(BaseModel):
    product_id: UUID
    sku: str
    total_available: int
    total_reserved: int
    warehouses: list[WarehouseStock]


class WarehouseAllocation(BaseModel):
    warehouse_id: UUID
    quantity: int


class InventoryChange(BaseModel):
    product_id: UUID
    sku: str
    quantity: int
    action: Literal["reserved", "released"]
    allocations: list[WarehouseAllocation]


class PaymentDetails(BaseModel):
    payment_id: UUID
    payment_reference: str
    order_id: UUID
    order_number: str
    amount: Decimal
    status: PaymentStatus
    created_at: datetime


class OrderPayments(BaseModel):
    order_id: UUID
    order_number: str
    payments: list[PaymentDetails]


class RefundableAmount(BaseModel):
    payment_id: UUID
    payment_reference: str
    status: PaymentStatus
    captured_amount: Decimal
    processed_refunds: Decimal
    reserved_refunds: Decimal
    refundable_amount: Decimal


class RefundDetails(OperationData):
    refund_reference: str
    payment_id: UUID
    order_id: UUID
    amount: Decimal
    status: RefundStatus
    created_at: datetime
    simulated: Literal[True] = True


class ReplacementDetails(OperationData):
    order_id: UUID
    order_number: str
    order_item_id: UUID
    quantity: int
    created_at: datetime
    status: Literal["reserved"] = "reserved"
    allocations: list[WarehouseAllocation]
