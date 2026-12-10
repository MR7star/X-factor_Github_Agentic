from datetime import datetime
from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from backend.app.db.base import Base, utc_now
from backend.app.db.types import UTCDateTime


class ExecutionAuditEvent(Base):
    """Append-only observable event ordered within a durable execution."""

    __tablename__ = "execution_audit_events"
    __table_args__ = (
        UniqueConstraint("execution_id", "sequence_number", name="uq_audit_execution_sequence"),
        UniqueConstraint("execution_id", "event_key", name="uq_audit_execution_event_key"),
        CheckConstraint("sequence_number > 0", name="positive_sequence_number"),
        CheckConstraint("length(event_type) > 0", name="nonempty_event_type"),
        Index("ix_audit_execution_time", "execution_id", "occurred_at"),
    )

    execution_id: Mapped[UUID] = mapped_column(ForeignKey("agent_executions.id", ondelete="CASCADE"), nullable=False)
    sequence_number: Mapped[int] = mapped_column(Integer, nullable=False)
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    event_key: Mapped[str | None] = mapped_column(String(160), nullable=True)
    actor_category: Mapped[str] = mapped_column(String(24), nullable=False)
    metadata_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    correlation_id: Mapped[UUID | None] = mapped_column(nullable=True, index=True)
    operation_id: Mapped[UUID | None] = mapped_column(nullable=True, index=True)
    occurred_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False, default=utc_now, index=True)


class VerificationRecord(Base):
    """Immutable result for one independent verification attempt."""

    __tablename__ = "verification_records"
    __table_args__ = (
        CheckConstraint("verification_type IN ('REFUND','REPLACEMENT','READ_ONLY')", name="valid_verification_type"),
        CheckConstraint("status IN ('VERIFIED','FAILED','INCONCLUSIVE','NOT_APPLICABLE')", name="valid_status"),
        CheckConstraint("attempt_number > 0", name="positive_attempt_number"),
        Index("ix_verification_execution_time", "execution_id", "verified_at"),
        Index("ix_verification_operation", "operation_id", "verified_at"),
    )

    execution_id: Mapped[UUID] = mapped_column(ForeignKey("agent_executions.id", ondelete="CASCADE"), nullable=False)
    customer_id: Mapped[UUID] = mapped_column(ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False)
    operation_id: Mapped[UUID | None] = mapped_column(nullable=True)
    verification_type: Mapped[str] = mapped_column(String(16), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    evidence_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    reason_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    policy_references_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    approval_references_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    attempt_number: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    verified_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False, default=utc_now, index=True)
