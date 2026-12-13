from typing import Annotated
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from backend.app.auth.dependencies import current_user, require_roles
from backend.app.api.schemas.resources import ResourceOrder, ResourcePayment, ResourceProduct, ResourceRefund
from backend.app.db.types import to_minor_units
from backend.app.db.session import get_db
from backend.app.models import (AppUser, Customer, Inventory, Order, OrderItem, Payment, Product,
                                Refund, Replacement, Warehouse)

router = APIRouter(prefix="/api/v1/resources", tags=["Enterprise resources"])


def _money_exact(value: Decimal) -> str:
    """Serialize stored cent-exact Decimal values without JavaScript float conversion."""
    to_minor_units(value)  # Reject unsupported fractions rather than silently rounding.
    return format(value, ".2f")


def _ensure_customer(user: AppUser) -> UUID:
    if user.role == "CUSTOMER" and user.customer_id:
        return user.customer_id
    raise HTTPException(403, "This view is available to customer accounts.")


def _order_query(user: AppUser, session: Session, order_id: UUID | None = None, limit: int = 1):
    statement = select(Order).options(joinedload(Order.items).joinedload(OrderItem.product))
    if user.role != "ADMIN":
        ids = [user.customer_id] if user.role == "CUSTOMER" else [c.id for c in user.scopes]
        statement = statement.where(Order.customer_id.in_(ids))
    if order_id:
        statement = statement.where(Order.id == order_id)
    return session.scalars(statement.order_by(Order.created_at.desc(), Order.id.desc()).limit(limit)).unique().all()


@router.get("/me")
def my_customer(user: Annotated[AppUser, Depends(current_user)], session: Annotated[Session, Depends(get_db)]) -> dict:
    customer_id = _ensure_customer(user)
    row = session.get(Customer, customer_id)
    if row is None:
        raise HTTPException(404, "Customer record was not found.")
    return {"id": row.id, "name": row.name, "email": row.email, "phone": row.phone,
            "created_at": row.created_at, "updated_at": row.updated_at}


@router.get("/orders", response_model=list[ResourceOrder])
def order_list(user: Annotated[AppUser, Depends(current_user)], session: Annotated[Session, Depends(get_db)],
               limit: Annotated[int, Query(ge=1, le=100)] = 50) -> list[dict]:
    rows = _order_query(user, session, limit=limit)
    return [{"id": r.id, "order_number": r.order_number, "customer_id": r.customer_id, "status": r.status,
             "total_amount": r.total_amount, "total_amount_exact": _money_exact(r.total_amount),
             "created_at": r.created_at, "updated_at": r.updated_at,
             "items": [{"id": i.id, "product_id": i.product_id, "sku": i.product.sku, "name": i.product.name,
                       "quantity": i.quantity, "unit_price": i.unit_price,
                       "unit_price_exact": _money_exact(i.unit_price), "subtotal": i.subtotal,
                       "subtotal_exact": _money_exact(i.subtotal)} for i in r.items]}
            for r in rows]


@router.get("/orders/{order_id}", response_model=ResourceOrder)
def order_detail(order_id: UUID, user: Annotated[AppUser, Depends(current_user)],
                 session: Annotated[Session, Depends(get_db)]) -> dict:
    rows = _order_query(user, session, order_id)
    if not rows:
        raise HTTPException(404, "Order was not found.")
    r = rows[0]
    return {"id": r.id, "order_number": r.order_number, "customer_id": r.customer_id, "status": r.status,
            "total_amount": r.total_amount, "total_amount_exact": _money_exact(r.total_amount),
            "created_at": r.created_at, "updated_at": r.updated_at,
            "items": [{"id": i.id, "product_id": i.product_id, "sku": i.product.sku, "name": i.product.name,
                       "quantity": i.quantity, "unit_price": i.unit_price,
                       "unit_price_exact": _money_exact(i.unit_price), "subtotal": i.subtotal,
                       "subtotal_exact": _money_exact(i.subtotal)} for i in r.items]}


@router.get("/payments", response_model=list[ResourcePayment])
def payment_list(user: Annotated[AppUser, Depends(current_user)], session: Annotated[Session, Depends(get_db)]) -> list[dict]:
    statement = select(Payment).options(joinedload(Payment.order)).order_by(Payment.created_at.desc())
    if user.role != "ADMIN":
        ids = [user.customer_id] if user.role == "CUSTOMER" else [c.id for c in user.scopes]
        statement = statement.join(Order).where(Order.customer_id.in_(ids))
    return [{"id": p.id, "order_id": p.order_id, "order_number": p.order.order_number,
             "amount": p.amount, "amount_exact": _money_exact(p.amount),
             "status": p.status, "payment_reference": p.payment_reference,
             "created_at": p.created_at} for p in session.scalars(statement).all()]


@router.get("/refunds", response_model=list[ResourceRefund])
def refund_list(user: Annotated[AppUser, Depends(current_user)], session: Annotated[Session, Depends(get_db)]) -> list[dict]:
    statement = select(Refund).options(joinedload(Refund.payment).joinedload(Payment.order)).order_by(Refund.created_at.desc())
    if user.role != "ADMIN":
        ids = [user.customer_id] if user.role == "CUSTOMER" else [c.id for c in user.scopes]
        statement = statement.join(Payment).join(Order).where(Order.customer_id.in_(ids))
    return [{"id": r.id, "payment_id": r.payment_id, "order_id": r.payment.order_id,
             "amount": r.amount, "amount_exact": _money_exact(r.amount),
             "status": r.status, "refund_reference": r.refund_reference,
             "reason": r.reason, "created_at": r.created_at} for r in session.scalars(statement).all()]


@router.get("/products", response_model=list[ResourceProduct])
def product_list(user: Annotated[AppUser, Depends(require_roles("ADMIN"))], session: Annotated[Session, Depends(get_db)]) -> list[dict]:
    return [{"id": p.id, "sku": p.sku, "name": p.name, "description": p.description,
             "unit_price": p.unit_price, "unit_price_exact": _money_exact(p.unit_price),
             "is_active": p.is_active}
            for p in session.scalars(select(Product).where(Product.is_active.is_(True)).order_by(Product.name))]


@router.get("/inventory")
def inventory_list(user: Annotated[AppUser, Depends(require_roles("ADMIN"))], session: Annotated[Session, Depends(get_db)]) -> list[dict]:
    rows = session.scalars(select(Inventory).options(joinedload(Inventory.product), joinedload(Inventory.warehouse))
                           .order_by(Inventory.product_id, Inventory.warehouse_id)).all()
    return [{"product_id": r.product_id, "sku": r.product.sku, "product_name": r.product.name,
             "warehouse_id": r.warehouse_id, "warehouse": r.warehouse.name,
             "available": r.quantity_available, "reserved": r.quantity_reserved} for r in rows]


@router.get("/warehouses")
def warehouse_list(user: Annotated[AppUser, Depends(require_roles("ADMIN"))], session: Annotated[Session, Depends(get_db)]) -> list[dict]:
    return [{"id": w.id, "name": w.name, "location": w.location, "created_at": w.created_at}
            for w in session.scalars(select(Warehouse).order_by(Warehouse.name))]


@router.get("/replacements")
def replacement_list(user: Annotated[AppUser, Depends(current_user)], session: Annotated[Session, Depends(get_db)]) -> list[dict]:
    statement = select(Replacement).options(joinedload(Replacement.order_item).joinedload(OrderItem.order))
    if user.role != "ADMIN":
        ids = [user.customer_id] if user.role == "CUSTOMER" else [c.id for c in user.scopes]
        statement = statement.join(OrderItem).join(Order).where(Order.customer_id.in_(ids))
    return [{"id": r.id, "order_id": r.order_item.order_id, "order_number": r.order_item.order.order_number,
             "order_item_id": r.order_item_id, "quantity": r.quantity, "created_at": r.created_at}
            for r in session.scalars(statement.order_by(Replacement.created_at.desc())).all()]
