"""Independent replacement allocation and inventory invariant verification."""

from sqlalchemy import func, select
from sqlalchemy.orm import joinedload, selectinload

from backend.app.models import Order, OrderItem, Replacement, ReplacementAllocation
from backend.app.verification.common import approval_is_consumed, outcome
from backend.app.verification.contracts import VerificationOutcome, VerificationRequest, VerificationStatus


def verify_replacement(session, request: VerificationRequest) -> VerificationOutcome:
    if not all((request.operation_id, request.resource_id, request.idempotency_key, request.expected_quantity)):
        return outcome(request, VerificationStatus.FAILED, "INCOMPLETE_OPERATION_EVIDENCE", [])
    rows = list(session.scalars(select(Replacement).join(OrderItem).join(Order).where(
        Replacement.id == request.operation_id, Replacement.order_item_id == request.resource_id,
        Replacement.idempotency_key == request.idempotency_key, Order.customer_id == request.customer_id,
    ).options(joinedload(Replacement.order_item).joinedload(OrderItem.order),
              selectinload(Replacement.allocations).joinedload(ReplacementAllocation.inventory))))
    if len(rows) != 1:
        reason = "MISSING_OPERATION_RECORD" if not rows else "DUPLICATE_OPERATION_RECORD"
        return outcome(request, VerificationStatus.FAILED, reason, [{"matching_rows": len(rows)}])
    replacement = rows[0]
    allocations = replacement.allocations
    allocated = sum(row.quantity for row in allocations)
    total_replaced = session.scalar(select(func.coalesce(func.sum(Replacement.quantity), 0)).where(
        Replacement.order_item_id == replacement.order_item_id,
    )) or 0
    evidence = [{"replacement_id": str(replacement.id), "order_item_id": str(replacement.order_item_id),
                 "quantity": replacement.quantity, "allocated_quantity": allocated,
                 "total_replaced_for_item": total_replaced,
                 "allocations": [{"inventory_id": str(row.inventory_id), "quantity": row.quantity,
                                  "reserved": row.inventory.quantity_reserved,
                                  "product_id": str(row.inventory.product_id)} for row in allocations]}]
    inventory_ids = [row.inventory_id for row in allocations]
    held = ({inventory_id: quantity for inventory_id, quantity in session.execute(
        select(ReplacementAllocation.inventory_id, func.sum(ReplacementAllocation.quantity))
        .where(ReplacementAllocation.inventory_id.in_(inventory_ids))
        .group_by(ReplacementAllocation.inventory_id)
    )} if inventory_ids else {})
    valid = (
        replacement.quantity == request.expected_quantity and allocated == replacement.quantity
        and total_replaced <= replacement.order_item.quantity
        and all(row.inventory.product_id == replacement.order_item.product_id
                and row.inventory.quantity_reserved >= held.get(row.inventory_id, 0) for row in allocations)
    )
    if not valid:
        return outcome(request, VerificationStatus.FAILED, "REPLACEMENT_ALLOCATION_OR_QUANTITY_MISMATCH", evidence)
    if not approval_is_consumed(session, request):
        return outcome(request, VerificationStatus.FAILED, "APPROVAL_NOT_CONSUMED_FOR_OPERATION", evidence)
    return outcome(request, VerificationStatus.VERIFIED, None, evidence)
