from datetime import datetime
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.db.base import Base, utc_now
from backend.app.db.types import UTCDateTime

if TYPE_CHECKING:
    from backend.app.models.customer import Customer


class AgentExecution(Base):
    """Durable, versioned agent graph checkpoint without provider secrets or free-form reasoning."""

    __tablename__ = "agent_executions"
    __table_args__ = (
        UniqueConstraint("customer_id", "submission_key", name="uq_execution_customer_submission_key"),
        CheckConstraint("status IN ('RUNNING','PAUSED_FOR_APPROVAL','COMPLETED','FAILED','NEEDS_CLARIFICATION','REQUIRES_APPROVAL','UNRESOLVED','LIMIT_REACHED','ESCALATED','CANCELLED')", name="valid_status"),
        CheckConstraint("iterations >= 0 AND tool_calls >= 0 AND retry_count >= 0", name="nonnegative_counters"),
        CheckConstraint("state_version > 0", name="positive_state_version"),
        Index("ix_agent_executions_customer_status", "customer_id", "status"),
    )

    customer_id: Mapped[UUID] = mapped_column(ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False)
    initiated_by_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("app_users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    submission_key: Mapped[str | None] = mapped_column(String(128), nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="RUNNING", index=True)
    ai_provider: Mapped[str] = mapped_column(String(32), nullable=False, default="legacy", server_default="legacy")
    ai_model: Mapped[str] = mapped_column(String(128), nullable=False, default="legacy", server_default="legacy")
    embedding_provider: Mapped[str] = mapped_column(String(32), nullable=False, default="legacy", server_default="legacy")
    embedding_identity: Mapped[str] = mapped_column(String(160), nullable=False, default="legacy", server_default="legacy")
    original_request: Mapped[str] = mapped_column(Text, nullable=False)
    checkpoint_json: Mapped[str] = mapped_column(Text, nullable=False)
    current_step: Mapped[str] = mapped_column(String(64), nullable=False, default="validate_request")
    iterations: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tool_calls: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    retry_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    retry_counters_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    logical_operation_ids_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    pending_approval_id: Mapped[UUID | None] = mapped_column(nullable=True, index=True)
    state_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    remaining_seconds: Mapped[float] = mapped_column(nullable=False, default=45.0)
    resume_lease_token: Mapped[str | None] = mapped_column(String(64), nullable=True)
    resume_lease_expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now, onupdate=utc_now, nullable=False)

    customer: Mapped["Customer"] = relationship()
    approvals: Mapped[list["ApprovalRequestRecord"]] = relationship(back_populates="execution")


class ApprovalRequestRecord(Base):
    """Trusted human decision bound to one execution and canonical operation payload."""

    __tablename__ = "agent_approval_requests"
    __table_args__ = (
        CheckConstraint("operation IN ('process_refund','process_replacement')", name="valid_operation"),
        CheckConstraint("status IN ('PENDING','APPROVED','REJECTED','EXPIRED','CONSUMED','CANCELLED')", name="valid_status"),
        CheckConstraint("length(payload_hash) = 64", name="sha256_payload_hash"),
        Index("ix_approval_execution_status", "execution_id", "status"),
        Index("ix_approval_customer_status", "customer_id", "status"),
        Index("ix_approval_expiry", "status", "expires_at"),
        Index("ix_approval_source_grant", "source_grant_id"),
    )

    execution_id: Mapped[UUID] = mapped_column(ForeignKey("agent_executions.id", ondelete="CASCADE"), nullable=False)
    customer_id: Mapped[UUID] = mapped_column(ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False)
    operation: Mapped[str] = mapped_column(String(32), nullable=False)
    canonical_payload_json: Mapped[str] = mapped_column(Text, nullable=False)
    payload_hash: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    policy_evidence_refs_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="PENDING", index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    decision_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    trusted_approver_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    source_grant_id: Mapped[UUID | None] = mapped_column(nullable=True)
    decision_reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    consumed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    consumption_reference: Mapped[UUID | None] = mapped_column(nullable=True)

    execution: Mapped[AgentExecution] = relationship(back_populates="approvals")
