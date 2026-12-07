from decimal import Decimal
from typing import TYPE_CHECKING
import uuid

from sqlalchemy import CheckConstraint, ForeignKey, Integer, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.db.base import Base
from backend.app.db.types import MinorUnits

if TYPE_CHECKING:
    from backend.app.models.order import Order
    from backend.app.models.product import Product


class OrderItem(Base):
    """Line item belonging to an order."""

    __tablename__ = "order_items"
    __table_args__ = (
        CheckConstraint(
            "quantity = CAST(quantity AS INTEGER) AND quantity > 0",
            name="positive_quantity",
        ),
        CheckConstraint(
            "unit_price = CAST(unit_price AS BIGINT) AND unit_price >= 0",
            name="non_negative_unit_price",
        ),
        CheckConstraint(
            "subtotal = CAST(subtotal AS BIGINT) AND subtotal >= 0",
            name="non_negative_subtotal",
        ),
    )

    order_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("orders.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    product_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("products.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    unit_price: Mapped[Decimal] = mapped_column(MinorUnits(), nullable=False)
    subtotal: Mapped[Decimal] = mapped_column(MinorUnits(), nullable=False)

    order: Mapped["Order"] = relationship(back_populates="items")
    product: Mapped["Product"] = relationship(back_populates="order_items")
