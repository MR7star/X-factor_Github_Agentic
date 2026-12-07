from datetime import datetime
from decimal import Decimal
from typing import TYPE_CHECKING
import uuid

from sqlalchemy import (
    CheckConstraint,
    Enum as SAEnum,
    ForeignKey,
    String,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.db.base import Base, utc_now
from backend.app.db.types import MinorUnits, UTCDateTime
from backend.app.models.enums import PaymentStatus

if TYPE_CHECKING:
    from backend.app.models.order import Order
    from backend.app.models.refund import Refund


class Payment(Base):
    """Order payment transaction record."""

    __tablename__ = "payments"
    __table_args__ = (
        CheckConstraint(
            "amount = CAST(amount AS BIGINT) AND amount > 0",
            name="positive_payment_amount",
        ),
    )

    order_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("orders.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    amount: Mapped[Decimal] = mapped_column(MinorUnits(), nullable=False)
    status: Mapped[PaymentStatus] = mapped_column(
        SAEnum(PaymentStatus, native_enum=False, length=32, create_constraint=True),
        default=PaymentStatus.PENDING,
        nullable=False,
        index=True,
    )
    payment_reference: Mapped[str] = mapped_column(
        String(128), unique=True, nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utc_now, nullable=False
    )

    order: Mapped["Order"] = relationship(back_populates="payments")
    refunds: Mapped[list["Refund"]] = relationship(
        back_populates="payment", passive_deletes="all"
    )
