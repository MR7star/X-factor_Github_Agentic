from decimal import Decimal
from datetime import datetime
from enum import StrEnum
from uuid import UUID

from pydantic import BaseModel, Field


class VerificationStatus(StrEnum):
    VERIFIED = "VERIFIED"
    FAILED = "FAILED"
    INCONCLUSIVE = "INCONCLUSIVE"
    NOT_APPLICABLE = "NOT_APPLICABLE"


class VerificationType(StrEnum):
    REFUND = "REFUND"
    REPLACEMENT = "REPLACEMENT"
    READ_ONLY = "READ_ONLY"


class VerificationRequest(BaseModel):
    execution_id: UUID
    customer_id: UUID
    verification_type: VerificationType
    operation_id: UUID | None = None
    operation: str | None = None
    resource_id: UUID | None = None
    expected_amount: Decimal | None = None
    expected_quantity: int | None = None
    idempotency_key: str | None = None
    approval_id: UUID | None = None
    evidence_id: str | None = None
    tool_name: str | None = None
    observation: dict = Field(default_factory=dict)
    arguments: dict = Field(default_factory=dict)
    policy_references: list[dict] = Field(default_factory=list)


class VerificationOutcome(BaseModel):
    verification_type: VerificationType
    status: VerificationStatus
    operation_id: UUID | None = None
    evidence: list[dict] = Field(default_factory=list)
    reason_code: str | None = None
    policy_references: list[dict] = Field(default_factory=list)
    approval_references: list[dict] = Field(default_factory=list)
    verification_id: UUID | None = None
    attempt_number: int = 1
    verified_at: datetime | None = None


class VerificationBatch(BaseModel):
    outcomes: list[VerificationOutcome] = Field(default_factory=list)

    @property
    def successful(self) -> bool:
        return bool(self.outcomes) and all(
            outcome.status in {VerificationStatus.VERIFIED, VerificationStatus.NOT_APPLICABLE}
            for outcome in self.outcomes
        )
