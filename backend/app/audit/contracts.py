from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class TrustedAuditCaller(BaseModel):
    """Customer scope supplied by a trusted internal application caller."""

    customer_id: UUID


class AuditEventView(BaseModel):
    event_id: UUID
    execution_id: UUID
    sequence_number: int
    event_type: str
    actor_category: str
    metadata: dict = Field(default_factory=dict)
    correlation_id: UUID | None = None
    operation_id: UUID | None = None
    occurred_at: datetime


class ExecutionSummary(BaseModel):
    execution_id: UUID
    customer_id: UUID
    status: str
    current_step: str
    iterations: int
    tool_calls: int
    retry_count: int
    created_at: datetime
    updated_at: datetime


class VerificationView(BaseModel):
    verification_id: UUID
    execution_id: UUID
    operation_id: UUID | None
    verification_type: str
    status: str
    evidence: list[dict]
    reason_code: str | None
    policy_references: list[dict]
    approval_references: list[dict]
    attempt_number: int
    verified_at: datetime


class ExecutionAuditHistory(BaseModel):
    summary: ExecutionSummary
    timeline: list[AuditEventView]
    tool_invocations: list[AuditEventView]
    policy_evidence_references: list[dict]
    approvals: list[dict]
    recovery_attempts: list[AuditEventView]
    verification_results: list[VerificationView]
    final_status: str
