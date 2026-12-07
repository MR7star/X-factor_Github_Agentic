from datetime import datetime
from decimal import Decimal
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, CheckConstraint, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.db.base import Base, utc_now
from backend.app.db.types import MinorUnits, UTCDateTime

if TYPE_CHECKING:
    from backend.app.models.inventory import Inventory
    from backend.app.models.order_item import OrderItem


class Product(Base):
    """Catalog product record."""

    __tablename__ = "products"
    __table_args__ = (
        CheckConstraint(
            "unit_price = CAST(unit_price AS BIGINT) AND unit_price >= 0",
            name="non_negative_unit_price",
        ),
    )

    sku: Mapped[str] = mapped_column(
        String(64), unique=True, nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    unit_price: Mapped[Decimal] = mapped_column(MinorUnits(), nullable=False)
    is_active: Mapped[bool] = mapped_column(
        Boolean(create_constraint=True, name="active_status"), default=True, nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utc_now, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utc_now, onupdate=utc_now, nullable=False
    )

    order_items: Mapped[list["OrderItem"]] = relationship(
        back_populates="product", passive_deletes="all"
    )
    inventory_records: Mapped[list["Inventory"]] = relationship(
        back_populates="product", cascade="all, delete", passive_deletes=True
    )
