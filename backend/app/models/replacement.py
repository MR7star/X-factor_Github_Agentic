from datetime import datetime
from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey, Integer, String, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.db.base import Base, utc_now
from backend.app.db.types import UTCDateTime
from backend.app.models.inventory import Inventory
from backend.app.models.order_item import OrderItem


class Replacement(Base):
    """A recorded replacement request with stock reserved for an order item."""

    __tablename__ = "replacements"
    __table_args__ = (
        CheckConstraint("quantity = CAST(quantity AS INTEGER) AND quantity > 0", name="positive_quantity"),
    )

    order_item_id: Mapped[UUID] = mapped_column(
        Uuid(), ForeignKey("order_items.id", ondelete="RESTRICT"), index=True
    )
    quantity: Mapped[int] = mapped_column(Integer)
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)

    order_item: Mapped[OrderItem] = relationship()
    allocations: Mapped[list["ReplacementAllocation"]] = relationship(
        back_populates="replacement", passive_deletes="all"
    )


class ReplacementAllocation(Base):
    """Warehouse-level inventory held for a replacement."""

    __tablename__ = "replacement_allocations"
    __table_args__ = (
        UniqueConstraint("replacement_id", "inventory_id", name="uq_replacement_inventory"),
        CheckConstraint("quantity = CAST(quantity AS INTEGER) AND quantity > 0", name="positive_quantity"),
    )

    replacement_id: Mapped[UUID] = mapped_column(
        Uuid(), ForeignKey("replacements.id", ondelete="RESTRICT")
    )
    inventory_id: Mapped[UUID] = mapped_column(
        Uuid(), ForeignKey("inventories.id", ondelete="RESTRICT"), index=True
    )
    quantity: Mapped[int] = mapped_column(Integer)

    replacement: Mapped[Replacement] = relationship(back_populates="allocations")
    inventory: Mapped[Inventory] = relationship()
