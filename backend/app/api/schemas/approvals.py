"""Public approval response contracts; internal checkpoint and grant data stay private."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints


ExactApprovalAmount = Annotated[str, StringConstraints(pattern=r"^(?:0|[1-9][0-9]*)\.[0-9]{2}$")]


class RefundApprovalPayload(BaseModel):
    operation: Literal["process_refund"]
    resource_id: UUID
    amount: ExactApprovalAmount


class ReplacementApprovalPayload(BaseModel):
    operation: Literal["process_replacement"]
    resource_id: UUID
    quantity: int = Field(gt=0)


ApprovalPayload = Annotated[
    RefundApprovalPayload | ReplacementApprovalPayload, Field(discriminator="operation")
]
ApprovalStatus = Literal["PENDING", "APPROVED", "REJECTED", "EXPIRED", "CONSUMED", "CANCELLED"]


class _ApprovalBase(BaseModel):
    approval_id: UUID
    execution_id: UUID
    customer_id: UUID
    operation: Literal["process_refund", "process_replacement"]
    payload: ApprovalPayload
    status: ApprovalStatus
    created_at: datetime
    expires_at: datetime
    decision_at: datetime | None
    decision_reason: str | None


class ApprovalQueueView(_ApprovalBase):
    """Queue and detail share the existing public field names."""

    policy_evidence_references: list[dict[str, str]]
    approver_id: str | None


class ApprovalDecisionView(_ApprovalBase):
    """Decision keeps the existing service response field names."""

    policy_evidence_refs: list[dict[str, str]]
    trusted_approver_id: str | None
    consumed_at: datetime | None
    consumption_reference: UUID | None


class ExecutionApprovalView(BaseModel):
    approval_id: UUID | None
    status: ApprovalStatus | None
    expires_at: datetime | None
