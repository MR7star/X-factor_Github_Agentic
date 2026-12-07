from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.app.models import Inventory, OrderItem, OrderStatus, Replacement, ReplacementAllocation
from backend.app.schemas.common import ErrorCode
from backend.app.schemas.enterprise import ReplacementDetails, ReplacementInput, WarehouseAllocation
from backend.app.services.errors import BusinessError, idempotency_conflict
from backend.app.services.inventory import reserve_stock, stock_rows
from backend.app.services.orders import find_order
from backend.app.services.transactions import acquire_sqlite_writer


def _replacement_details(replacement: Replacement, *, replayed: bool = False) -> ReplacementDetails:
    order = replacement.order_item.order
    allocations = [
        WarehouseAllocation(warehouse_id=row.inventory.warehouse_id, quantity=row.quantity)
        for row in replacement.allocations
    ]
    return ReplacementDetails(
        operation_id=replacement.id,
        replayed=replayed,
        order_id=order.id,
        order_number=order.order_number,
        order_item_id=replacement.order_item_id,
        quantity=replacement.quantity,
        created_at=replacement.created_at,
        allocations=sorted(allocations, key=lambda row: row.warehouse_id),
    )


def process_replacement(session: Session, request: ReplacementInput) -> ReplacementDetails:
    acquire_sqlite_writer(session, Inventory.__table__)
    existing = session.scalar(
        select(Replacement).where(Replacement.idempotency_key == request.idempotency_key)
    )
    if existing is not None:
        order = existing.order_item.order
        same_order = order.id == request.order_id if request.order_id else order.order_number == request.order_number
        if not same_order or existing.order_item_id != request.order_item_id or existing.quantity != request.quantity:
            raise idempotency_conflict()
        return _replacement_details(existing, replayed=True)

    order = find_order(session, request)
    item = session.scalar(
        select(OrderItem).where(OrderItem.id == request.order_item_id, OrderItem.order_id == order.id)
    )
    if item is None:
        raise BusinessError(ErrorCode.ORDER_ITEM_NOT_FOUND, "The order item was not found on this order.")
    if order.status != OrderStatus.DELIVERED:
        raise BusinessError(ErrorCode.ORDER_NOT_ELIGIBLE, "Only delivered orders are eligible for replacement.")

    already_replaced = session.scalar(
        select(func.sum(Replacement.quantity)).where(Replacement.order_item_id == item.id)
    ) or 0
    if request.quantity > item.quantity - already_replaced:
        raise BusinessError(
            ErrorCode.REPLACEMENT_QUANTITY_EXCEEDED,
            "The request exceeds the remaining replaceable quantity for this item.",
        )

    rows = stock_rows(session, item.product_id)
    reservations = reserve_stock(rows, request.quantity, error_code=ErrorCode.OUT_OF_STOCK)
    replacement = Replacement(
        order_item=item,
        quantity=request.quantity,
        idempotency_key=request.idempotency_key,
        allocations=[
            ReplacementAllocation(inventory=inventory, quantity=quantity)
            for inventory, quantity in reservations
        ],
    )
    session.add(replacement)
    session.flush()
    return _replacement_details(replacement)
