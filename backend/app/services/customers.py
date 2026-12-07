from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.models import Customer, Order
from backend.app.schemas.common import ErrorCode
from backend.app.schemas.enterprise import CustomerDetails, CustomerLookup, CustomerOrders
from backend.app.services.errors import BusinessError
from backend.app.services.orders import summarize_order


def _find_customer(session: Session, lookup: CustomerLookup) -> Customer:
    identifier = Customer.id == lookup.customer_id if lookup.customer_id else Customer.email == lookup.email
    customer = session.scalar(select(Customer).where(identifier))
    if customer is None:
        raise BusinessError(ErrorCode.CUSTOMER_NOT_FOUND, "Customer was not found.")
    return customer


def get_customer_details(session: Session, lookup: CustomerLookup) -> CustomerDetails:
    customer = _find_customer(session, lookup)
    return CustomerDetails(
        customer_id=customer.id,
        name=customer.name,
        created_at=customer.created_at,
        updated_at=customer.updated_at,
    )


def get_customer_orders(session: Session, lookup: CustomerLookup) -> CustomerOrders:
    customer = _find_customer(session, lookup)
    orders = session.scalars(
        select(Order).where(Order.customer_id == customer.id).order_by(Order.created_at.desc(), Order.id)
    )
    return CustomerOrders(customer_id=customer.id, orders=[summarize_order(order) for order in orders])
