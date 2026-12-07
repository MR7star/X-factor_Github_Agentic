"""Populate the configured database with repeatable fictional Stage 3 data."""

from collections.abc import Iterable
from decimal import Decimal
from uuid import NAMESPACE_URL, UUID, uuid5

from sqlalchemy.orm import Session

from backend.app.core.config import get_settings
from backend.app.db.base import Base
from backend.app.db.session import Database
from backend.app.db.types import from_minor_units, to_minor_units
from backend.app.models import Customer, Inventory, Order, OrderItem, OrderStatus, Payment, PaymentStatus, Product, Warehouse
from backend.app.services.transactions import acquire_sqlite_writer


def _demo_id(key: str) -> UUID:
    return uuid5(NAMESPACE_URL, f"urn:xfactor:stage3:demo:{key}")


DEMO_CUSTOMER_IDS = (_demo_id("customer-river"), _demo_id("customer-avery"))


def _insert_missing(session: Session, records: Iterable[Base]) -> int:
    inserted = 0
    for record in records:
        if session.get(type(record), record.id) is None:
            session.add(record)
            inserted += 1
    session.flush()
    return inserted


def seed_demo(session: Session) -> int:
    """Insert missing demo records and retain any changes from earlier demonstrations."""
    customers = (
        Customer(id=DEMO_CUSTOMER_IDS[0], name="River Example", email="river@example.test"),
        Customer(id=DEMO_CUSTOMER_IDS[1], name="Avery Example", email="avery@example.test"),
    )
    headset = Product(
        id=_demo_id("product-headset"), sku="DEMO-HEADSET", name="Demo Headset", unit_price=Decimal("19.95")
    )
    cable = Product(
        id=_demo_id("product-cable"), sku="DEMO-CABLE", name="Demo Cable", unit_price=Decimal("7.50")
    )
    warehouses = (
        Warehouse(id=_demo_id("warehouse-east"), name="Demo East", location="Fictional East"),
        Warehouse(id=_demo_id("warehouse-west"), name="Demo West", location="Fictional West"),
    )
    order_scenarios = (
        ("REPLACE", customers[0], headset, 4),
        ("OOS", customers[0], cable, 2),
        ("REFUND", customers[1], headset, 2),
        ("PARTIAL", customers[1], cable, 4),
    )
    orders = []
    items = []
    payments = []
    for scenario, customer, product, quantity in order_scenarios:
        total = from_minor_units(to_minor_units(product.unit_price) * quantity)
        order = Order(
            id=_demo_id(f"order-{scenario}"),
            customer_id=customer.id,
            order_number=f"DEMO-ORDER-{scenario}",
            status=OrderStatus.DELIVERED,
            total_amount=total,
        )
        orders.append(order)
        items.append(OrderItem(
            id=_demo_id(f"item-{scenario}"), order_id=order.id, product_id=product.id,
            unit_price=product.unit_price, quantity=quantity, subtotal=total,
        ))
        payments.append(Payment(
            id=_demo_id(f"payment-{scenario}"), order_id=order.id,
            payment_reference=f"DEMO-PAY-{scenario}", amount=total, status=PaymentStatus.CAPTURED,
        ))

    stock = [
        Inventory(
            id=_demo_id(f"inventory-{product.sku}-{warehouse.id}"),
            product_id=product.id,
            warehouse_id=warehouse.id,
            quantity_available=quantity,
        )
        for product, quantities in ((headset, (3, 4)), (cable, (0, 0)))
        for warehouse, quantity in zip(warehouses, quantities, strict=True)
    ]
    with session.begin():
        acquire_sqlite_writer(session, Customer.__table__)
        count = _insert_missing(session, (*customers, headset, cable, *warehouses))
        count += _insert_missing(session, orders)
        count += _insert_missing(session, (*items, *payments, *stock))
    return count


def main() -> None:
    database = Database(get_settings().DATABASE_URL)
    try:
        with database.session() as session:
            count = seed_demo(session)
    finally:
        database.dispose()
    print(f"Demo seed complete. Inserted {count} records.")


if __name__ == "__main__":
    main()
