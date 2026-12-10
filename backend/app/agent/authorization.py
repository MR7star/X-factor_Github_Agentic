from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.agent.contracts import ApprovalRequest, TrustedCustomerContext
from backend.app.agent.tool_catalog import OwnCustomer, OwnedItem, RefundProposal, ReplacementProposal
from backend.app.models import Order, OrderItem, Payment
from backend.app.schemas.common import ToolInput
from backend.app.schemas.enterprise import OrderLookup, PaymentLookup


class AccessDenied(Exception):
    """An identifier did not match a resource owned by the trusted customer."""


class ApprovalRequired(Exception):
    def __init__(self, request: ApprovalRequest) -> None:
        super().__init__(request.operation)
        self.request = request


@dataclass(frozen=True)
class MutationGrant:
    request: ApprovalRequest
    key: str
    approval_id: UUID | None = None


def _owned_order(session: Session, customer_id: UUID, lookup: OrderLookup) -> UUID:
    identifier = Order.id == lookup.order_id if lookup.order_id else Order.order_number == lookup.order_number
    order_id = session.scalar(select(Order.id).where(identifier, Order.customer_id == customer_id))
    if order_id is None:
        raise AccessDenied
    return order_id


def _owned_payment(session: Session, customer_id: UUID, lookup: PaymentLookup) -> UUID:
    identifier = (
        Payment.id == lookup.payment_id if lookup.payment_id
        else Payment.payment_reference == lookup.payment_reference
    )
    payment_id = session.scalar(
        select(Payment.id).join(Order).where(identifier, Order.customer_id == customer_id)
    )
    if payment_id is None:
        raise AccessDenied
    return payment_id


def bind_authorized_input(
    session: Session, context: TrustedCustomerContext, request: ToolInput,
) -> tuple[dict, MutationGrant | None]:
    """Resolve identifiers in the trusted customer's scope and bind exact approvals."""
    if isinstance(request, OwnCustomer):
        return {"customer_id": context.customer_id}, None
    if isinstance(request, PaymentLookup):
        payment_id = _owned_payment(session, context.customer_id, request)
        if not isinstance(request, RefundProposal):
            return {"payment_id": payment_id}, None
        pending = ApprovalRequest(operation="process_refund", resource_id=payment_id, amount=request.amount)
        approval = next((grant for grant in context.refund_approvals
                         if grant.payment_id == payment_id and grant.amount == request.amount), None)
        if approval is None:
            raise ApprovalRequired(pending)
        key = f"xfactor-agent-refund-{approval.approval_id.hex}"
        return {
            "payment_id": payment_id, "amount": request.amount,
            "reason": "Trusted approval for a simulated refund", "idempotency_key": key,
        }, MutationGrant(pending, key, approval.approval_id)

    if isinstance(request, OrderLookup):
        order_id = _owned_order(session, context.customer_id, request)
        if not isinstance(request, OwnedItem):
            return {"order_id": order_id}, None
        product_id = session.scalar(select(OrderItem.product_id).where(
            OrderItem.id == request.order_item_id, OrderItem.order_id == order_id,
        ))
        if product_id is None:
            raise AccessDenied
        if not isinstance(request, ReplacementProposal):
            return {"product_id": product_id}, None
        pending = ApprovalRequest(
            operation="process_replacement", resource_id=request.order_item_id, quantity=request.quantity,
        )
        approval = next((grant for grant in context.replacement_approvals
                         if grant.order_item_id == request.order_item_id and grant.quantity == request.quantity), None)
        if approval is None:
            raise ApprovalRequired(pending)
        key = f"xfactor-agent-replacement-{approval.approval_id.hex}"
        return {
            "order_id": order_id, "order_item_id": request.order_item_id,
            "quantity": request.quantity, "idempotency_key": key,
        }, MutationGrant(pending, key, approval.approval_id)

    raise TypeError("Unexpected tool input schema.")
