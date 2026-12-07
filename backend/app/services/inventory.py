from collections.abc import Sequence
from typing import Literal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from backend.app.db.types import SQLITE_INTEGER_MAX
from backend.app.models import Inventory, Product, ReplacementAllocation, Warehouse
from backend.app.schemas.common import ErrorCode
from backend.app.schemas.enterprise import (
    ChangeInventoryInput,
    InventoryChange,
    InventoryLookup,
    InventorySnapshot,
    WarehouseAllocation,
    WarehouseStock,
)
from backend.app.services.errors import BusinessError
from backend.app.services.transactions import acquire_sqlite_writer


def _find_product(session: Session, lookup: InventoryLookup) -> Product:
    identifier = Product.id == lookup.product_id if lookup.product_id else Product.sku == lookup.sku
    product = session.scalar(select(Product).where(identifier))
    if product is None:
        raise BusinessError(ErrorCode.PRODUCT_NOT_FOUND, "Product was not found.")
    return product


def stock_rows(session: Session, product_id: UUID, warehouse_id: UUID | None = None) -> Sequence[Inventory]:
    statement = (
        select(Inventory)
        .where(Inventory.product_id == product_id)
        .options(joinedload(Inventory.warehouse))
        .order_by(Inventory.warehouse_id)
    )
    if warehouse_id is not None:
        if session.get(Warehouse, warehouse_id) is None:
            raise BusinessError(ErrorCode.WAREHOUSE_NOT_FOUND, "Warehouse was not found.")
        statement = statement.where(Inventory.warehouse_id == warehouse_id)
    return session.scalars(statement).all()


def check_inventory(session: Session, lookup: InventoryLookup) -> InventorySnapshot:
    product = _find_product(session, lookup)
    rows = stock_rows(session, product.id, lookup.warehouse_id)
    return InventorySnapshot(
        product_id=product.id,
        sku=product.sku,
        total_available=sum(row.quantity_available for row in rows),
        total_reserved=sum(row.quantity_reserved for row in rows),
        warehouses=[
            WarehouseStock(
                warehouse_id=row.warehouse_id,
                warehouse_name=row.warehouse.name,
                quantity_available=row.quantity_available,
                quantity_reserved=row.quantity_reserved,
            )
            for row in rows
        ],
    )


def reserve_stock(
    rows: Sequence[Inventory], quantity: int, *, error_code: ErrorCode = ErrorCode.INSUFFICIENT_STOCK
) -> list[tuple[Inventory, int]]:
    return _transfer_stock(rows, quantity, error_code=error_code)


def _transfer_stock(
    rows: Sequence[Inventory],
    quantity: int,
    *,
    error_code: ErrorCode,
    replacement_holds: dict[UUID, int] | None = None,
) -> list[tuple[Inventory, int]]:
    releasing = replacement_holds is not None
    remaining = quantity
    usable = 0
    allocations = []
    for row in rows:
        if replacement_holds is not None:
            source = max(0, row.quantity_reserved - replacement_holds.get(row.id, 0))
            destination = row.quantity_available
        else:
            source = row.quantity_available
            destination = row.quantity_reserved
        usable += source
        moved = min(remaining, source, SQLITE_INTEGER_MAX - destination)
        if moved:
            allocations.append((row, moved))
            remaining -= moved
        if not remaining:
            break

    if remaining:
        if usable >= quantity:
            raise BusinessError(
                ErrorCode.STOCK_CAPACITY_EXCEEDED,
                "The destination stock quantity would exceed storage capacity.",
            )
        message = "Insufficient releasable reserved stock." if releasing else "Insufficient available stock."
        raise BusinessError(error_code, message)

    for row, moved in allocations:
        delta = -moved if releasing else moved
        row.quantity_available -= delta
        row.quantity_reserved += delta
    return allocations


def _change_result(
    product: Product,
    quantity: int,
    action: Literal["reserved", "released"],
    allocations: list[tuple[Inventory, int]],
) -> InventoryChange:
    return InventoryChange(
        product_id=product.id,
        sku=product.sku,
        quantity=quantity,
        action=action,
        allocations=[
            WarehouseAllocation(warehouse_id=row.warehouse_id, quantity=count)
            for row, count in allocations
        ],
    )


def reserve_inventory(session: Session, request: ChangeInventoryInput) -> InventoryChange:
    acquire_sqlite_writer(session, Inventory.__table__)
    product = _find_product(session, request)
    rows = stock_rows(session, product.id, request.warehouse_id)
    allocations = reserve_stock(rows, request.quantity)
    return _change_result(product, request.quantity, "reserved", allocations)


def release_inventory(session: Session, request: ChangeInventoryInput) -> InventoryChange:
    acquire_sqlite_writer(session, Inventory.__table__)
    product = _find_product(session, request)
    rows = stock_rows(session, product.id, request.warehouse_id)
    statement = (
        select(ReplacementAllocation.inventory_id, func.sum(ReplacementAllocation.quantity))
        .join(Inventory)
        .where(Inventory.product_id == product.id)
        .group_by(ReplacementAllocation.inventory_id)
    )
    holds = {inventory_id: quantity for inventory_id, quantity in session.execute(statement)}
    allocations = _transfer_stock(
        rows,
        request.quantity,
        error_code=ErrorCode.INSUFFICIENT_RESERVED_STOCK,
        replacement_holds=holds,
    )
    return _change_result(product, request.quantity, "released", allocations)
