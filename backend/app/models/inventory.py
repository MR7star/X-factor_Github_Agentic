from datetime import datetime
from typing import TYPE_CHECKING
import uuid

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.db.base import Base, utc_now

if TYPE_CHECKING:
    from backend.app.models.product import Product
    from backend.app.models.warehouse import Warehouse


class Inventory(Base):
    """Per-warehouse product stock record."""

    __tablename__ = "inventories"
    __table_args__ = (
        UniqueConstraint(
            "product_id", "warehouse_id", name="uq_inventories_product_warehouse"
        ),
        CheckConstraint(
            "quantity_available >= 0", name="non_negative_quantity_available"
        ),
        CheckConstraint(
            "quantity_reserved >= 0", name="non_negative_quantity_reserved"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    product_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("products.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    warehouse_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("warehouses.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    quantity_available: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0
    )
    quantity_reserved: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now, nullable=False
    )

    product: Mapped["Product"] = relationship(back_populates="inventory_records")
    warehouse: Mapped["Warehouse"] = relationship(back_populates="inventory_records")
