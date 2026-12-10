"""Independent current-state checks for structured read-only tool outcomes."""

from uuid import UUID

from sqlalchemy import select

from backend.app.models import Order, OrderItem, Payment
from backend.app.schemas.enterprise import CustomerLookup, InventoryLookup
from backend.app.tools import TOOL_REGISTRY
from backend.app.verification.common import outcome
from backend.app.verification.contracts import VerificationOutcome, VerificationRequest, VerificationStatus


def verify_read_only(session, request: VerificationRequest) -> VerificationOutcome:
    name = request.tool_name
    tool = TOOL_REGISTRY.get(name or "")
    if tool is None or name in {"search_enterprise_policy", "reserve_inventory", "release_inventory"}:
        return outcome(request, VerificationStatus.NOT_APPLICABLE, "NO_AUTHORITATIVE_READ_VERIFIER", [])
    try:
        arguments = request.arguments
        if name in {"get_customer_details", "get_customer_orders"}:
            parsed = CustomerLookup(customer_id=request.customer_id)
        elif name == "check_inventory":
            order_id = UUID(arguments["order_id"]) if arguments.get("order_id") else None
            order_number = arguments.get("order_number")
            item_id = UUID(arguments["order_item_id"])
            identifier = Order.id == order_id if order_id else Order.order_number == order_number
            product_id = session.scalar(select(OrderItem.product_id).join(Order).where(
                identifier, Order.customer_id == request.customer_id,
                OrderItem.id == item_id, OrderItem.order_id == Order.id,
            ))
            if product_id is None:
                return outcome(request, VerificationStatus.FAILED, "RESOURCE_OWNERSHIP_MISMATCH", [])
            parsed = InventoryLookup(product_id=product_id)
        else:
            parsed = tool.input_schema.model_validate(arguments)
        actual = tool.execute_in_transaction(parsed, session=session).data.model_dump(mode="json")
    except Exception:
        return outcome(request, VerificationStatus.INCONCLUSIVE, "AUTHORITATIVE_READ_UNAVAILABLE", [])
    if name == "check_inventory":
        actual = {"total_available": actual["total_available"]}
    order_ids: list[UUID] = []
    if "order_id" in actual:
        order_ids.append(UUID(actual["order_id"]))
    order_ids.extend(UUID(row["order_id"]) for row in actual.get("orders", []))
    order_ids.extend(UUID(row["order_id"]) for row in actual.get("payments", []))
    if "payment_id" in actual:
        payment_order = session.scalar(select(Payment.order_id).where(Payment.id == UUID(actual["payment_id"])))
        if payment_order is not None:
            order_ids.append(payment_order)
    if order_ids:
        owned = set(session.scalars(select(Order.id).where(
            Order.id.in_(order_ids), Order.customer_id == request.customer_id,
        )))
        if len(owned) != len(set(order_ids)):
            return outcome(request, VerificationStatus.FAILED, "RESOURCE_OWNERSHIP_MISMATCH", [])
    if "customer_id" in actual and actual["customer_id"] != str(request.customer_id):
        return outcome(request, VerificationStatus.FAILED, "CUSTOMER_OWNERSHIP_MISMATCH", [])
    if request.observation != actual:
        return outcome(request, VerificationStatus.INCONCLUSIVE, "CURRENT_STATE_CHANGED", [
            {"historical_evidence_id": request.evidence_id, "current_data": actual},
        ])
    return outcome(request, VerificationStatus.VERIFIED, None, [
        {"historical_evidence_id": request.evidence_id, "source": "authoritative_database"},
    ])
