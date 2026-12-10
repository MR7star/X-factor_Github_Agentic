from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.app.db.types import from_minor_units, to_minor_units
from backend.app.models import (
    Inventory, Order, OrderItem, OrderStatus, Payment, PaymentStatus, PolicyDocument,
    Refund, RefundStatus, Replacement,
)
from backend.app.services.payments import get_refundable_amount
from backend.app.schemas.enterprise import PaymentLookup


@dataclass(frozen=True)
class PolicyDecision:
    allowed: bool
    code: str
    explanation: str
    policy_identifier: str | None = None


REQUIRED_POLICY_IDS = {"process_refund": "DEMO-REFUND-001", "process_replacement": "DEMO-REPLACE-001"}


def evaluate_operation(session: Session, *, operation: str, customer_id: UUID,
                       payment_id: UUID | None = None, amount: Decimal | None = None,
                       order_id: UUID | None = None, order_item_id: UUID | None = None,
                       quantity: int | None = None, idempotency_key: str | None = None) -> PolicyDecision:
    """Enforce versioned, machine-owned rules. Policy prose is deliberately not executable."""
    policy_id = REQUIRED_POLICY_IDS[operation]
    versions = list(session.scalars(select(PolicyDocument).where(
        PolicyDocument.policy_identifier == policy_id, PolicyDocument.active.is_(True),
        PolicyDocument.effective_date <= datetime.now(UTC).date(),
    )))
    if len(versions) != 1:
        return PolicyDecision(False, "POLICY_UNAVAILABLE" if not versions else "POLICY_CONFLICT",
                              "A single active policy version is required.", policy_id)
    if operation == "process_refund":
        if idempotency_key:
            replay = session.scalar(select(Refund).where(Refund.idempotency_key == idempotency_key))
            if replay and replay.payment_id == payment_id and replay.amount == amount and replay.status == RefundStatus.PROCESSED:
                return PolicyDecision(True, "ELIGIBLE", "The exact approved refund is an idempotent replay.", policy_id)
        payment = session.scalar(select(Payment).join(Order).where(
            Payment.id == payment_id, Order.customer_id == customer_id,
        ))
        if payment is None:
            return PolicyDecision(False, "ACCESS_DENIED", "The payment is unavailable to this customer.", policy_id)
        order_status = session.scalar(select(Order.status).where(Order.id == payment.order_id))
        if order_status != OrderStatus.DELIVERED:
            return PolicyDecision(False, "ORDER_NOT_ELIGIBLE", "Only delivered orders are eligible for this demo refund.", policy_id)
        if payment.status not in {PaymentStatus.CAPTURED, PaymentStatus.PARTIALLY_REFUNDED}:
            return PolicyDecision(False, "PAYMENT_NOT_REFUNDABLE", "The payment status is not eligible.", policy_id)
        refundable = get_refundable_amount(session, PaymentLookup(payment_id=payment.id)).refundable_amount
        if amount is None or amount <= 0 or to_minor_units(amount) > to_minor_units(refundable):
            return PolicyDecision(False, "REFUND_EXCEEDS_BALANCE", "The requested amount exceeds the eligible balance.", policy_id)
        pending = session.scalar(select(func.count()).select_from(Refund).where(
            Refund.payment_id == payment.id, Refund.status.in_((RefundStatus.PENDING, RefundStatus.APPROVED)),
        )) or 0
        if pending:
            return PolicyDecision(False, "REFUND_REVIEW_REQUIRED", "A pending refund requires review.", policy_id)
        return PolicyDecision(True, "ELIGIBLE", "Refund eligibility checks passed.", policy_id)

    if idempotency_key:
        replay = session.scalar(select(Replacement).join(Replacement.order_item).join(Order).where(
            Replacement.idempotency_key == idempotency_key, Order.customer_id == customer_id,
        ))
        if replay and replay.order_item_id == order_item_id and replay.quantity == quantity:
            return PolicyDecision(True, "ELIGIBLE", "The exact approved replacement is an idempotent replay.", policy_id)
    item = session.scalar(select(OrderItem).join(Order).where(
        OrderItem.id == order_item_id, Order.id == order_id, Order.customer_id == customer_id,
    ).options())
    if item is None:
        return PolicyDecision(False, "ACCESS_DENIED", "The order item is unavailable to this customer.", policy_id)
    order = session.get(Order, item.order_id)
    if order.status != OrderStatus.DELIVERED:
        return PolicyDecision(False, "ORDER_NOT_ELIGIBLE", "Only delivered orders are eligible.", policy_id)
    replaced = session.scalar(select(func.sum(Replacement.quantity)).where(Replacement.order_item_id == item.id)) or 0
    if quantity is None or quantity <= 0 or quantity > item.quantity - replaced:
        return PolicyDecision(False, "REPLACEMENT_QUANTITY_EXCEEDED", "Quantity exceeds eligible purchased units.", policy_id)
    available = session.scalar(select(func.coalesce(func.sum(Inventory.quantity_available), 0)).where(
        Inventory.product_id == item.product_id,
    )) or 0
    if available < quantity:
        return PolicyDecision(False, "OUT_OF_STOCK", "No replacement stock is available; evaluate an eligible refund separately.", policy_id)
    return PolicyDecision(True, "ELIGIBLE", "Replacement eligibility checks passed.", policy_id)
