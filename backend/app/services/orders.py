from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload, selectinload

from backend.app.models import Order, OrderItem
from backend.app.schemas.common import ErrorCode
from backend.app.schemas.enterprise import OrderDetails, OrderedProduct, OrderLookup, OrderSummary
from backend.app.services.errors import BusinessError


def find_order(session: Session, lookup: OrderLookup, *, with_items: bool = False) -> Order:
    identifier = Order.id == lookup.order_id if lookup.order_id else Order.order_number == lookup.order_number
    statement = select(Order).where(identifier)
    if with_items:
        statement = statement.options(selectinload(Order.items).joinedload(OrderItem.product))
    order = session.scalar(statement)
    if order is None:
        raise BusinessError(ErrorCode.ORDER_NOT_FOUND, "Order was not found.")
    return order


def summarize_order(order: Order) -> OrderSummary:
    return OrderSummary(
        order_id=order.id,
        order_number=order.order_number,
        customer_id=order.customer_id,
        status=order.status,
        total_amount=order.total_amount,
        created_at=order.created_at,
        updated_at=order.updated_at,
    )


def get_order_status(session: Session, lookup: OrderLookup) -> OrderSummary:
    return summarize_order(find_order(session, lookup))


def get_order_details(session: Session, lookup: OrderLookup) -> OrderDetails:
    order = find_order(session, lookup, with_items=True)
    return OrderDetails(
        **summarize_order(order).model_dump(),
        items=[
            OrderedProduct(
                order_item_id=item.id,
                product_id=item.product_id,
                sku=item.product.sku,
                name=item.product.name,
                quantity=item.quantity,
                unit_price=item.unit_price,
                subtotal=item.subtotal,
            )
            for item in sorted(order.items, key=lambda item: item.id)
        ],
    )
