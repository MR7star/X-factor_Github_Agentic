from datetime import datetime
from decimal import Decimal
from typing import TYPE_CHECKING
import uuid

from sqlalchemy import (
    CheckConstraint,
    Enum as SAEnum,
    ForeignKey,
    String,
    Text,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.db.base import Base, utc_now
from backend.app.db.types import MinorUnits, UTCDateTime
from backend.app.models.enums import RefundStatus

if TYPE_CHECKING:
    from backend.app.models.payment import Payment


class Refund(Base):
    """Refund transaction linked to a payment."""

    __tablename__ = "refunds"
    __table_args__ = (
        CheckConstraint(
            "amount = CAST(amount AS BIGINT) AND amount > 0",
            name="positive_refund_amount",
        ),
    )

    payment_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("payments.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    amount: Mapped[Decimal] = mapped_column(MinorUnits(), nullable=False)
    status: Mapped[RefundStatus] = mapped_column(
        SAEnum(RefundStatus, native_enum=False, length=32, create_constraint=True),
        default=RefundStatus.PENDING,
        nullable=False,
        index=True,
    )
    refund_reference: Mapped[str] = mapped_column(
        String(128), unique=True, nullable=False, index=True
    )
    idempotency_key: Mapped[str | None] = mapped_column(
        String(128), unique=True, index=True
    )
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utc_now, nullable=False
    )

    payment: Mapped["Payment"] = relationship(back_populates="refunds")
