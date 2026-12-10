from enum import StrEnum
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints, model_validator

from backend.app.schemas.common import PositiveMoney, Quantity, ToolInput


CustomerRequest = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]


class ExecutionStatus(StrEnum):
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    NEEDS_CLARIFICATION = "NEEDS_CLARIFICATION"
    REQUIRES_APPROVAL = "REQUIRES_APPROVAL"
    UNRESOLVED = "UNRESOLVED"
    LIMIT_REACHED = "LIMIT_REACHED"
    ESCALATED = "ESCALATED"
    CANCELLED = "CANCELLED"


class Objective(StrEnum):
    UNDERSTAND_REQUEST = "understand_request"
    INFORMATION = "information"
    REFUND = "refund"
    REPLACEMENT = "replacement"


class RefundApproval(ToolInput):
    approval_id: UUID
    payment_id: UUID
    amount: PositiveMoney


class ReplacementApproval(ToolInput):
    approval_id: UUID
    order_item_id: UUID
    quantity: Quantity


class TrustedCustomerContext(ToolInput):
    """Identity and explicit grants supplied by trusted application code."""

    customer_id: UUID
    execution_id: UUID | None = None
    refund_approvals: tuple[RefundApproval, ...] = ()
    replacement_approvals: tuple[ReplacementApproval, ...] = ()

    @model_validator(mode="after")
    def unique_approvals(self) -> Self:
        grants = self.refund_approvals + self.replacement_approvals
        if len({grant.approval_id for grant in grants}) != len(grants):
            raise ValueError("Approval identifiers must be unique.")
        refunds = {(grant.payment_id, grant.amount) for grant in self.refund_approvals}
        replacements = {(grant.order_item_id, grant.quantity) for grant in self.replacement_approvals}
        if len(refunds) != len(self.refund_approvals) or len(replacements) != len(self.replacement_approvals):
            raise ValueError("Only one approval per action and exact payload is allowed in a run.")
        return self


class ApprovalRequest(BaseModel):
    operation: Literal["process_refund", "process_replacement"]
    resource_id: UUID
    amount: PositiveMoney | None = None
    quantity: Quantity | None = None


class AgentError(BaseModel):
    code: str
    message: str


class ExecutionEvent(BaseModel):
    step: str
    summary: str


class ToolObservation(BaseModel):
    evidence_id: str
    tool: str
    success: bool
    data: dict | None = None
    error: AgentError | None = None


class AgentResult(BaseModel):
    execution_id: UUID
    status: ExecutionStatus
    objective: Objective
    final_response: str
    iterations: int
    tool_calls: int
    history: list[ExecutionEvent]
    observations: list[ToolObservation]
    errors: list[AgentError]
    approval_request: ApprovalRequest | None = None
    approval_id: UUID | None = None
    escalation_reason: str | None = None
    verification_results: list[dict] = Field(default_factory=list)


class FinishProposal(ToolInput):
    outcome: Literal["completed", "clarify", "unresolved"]
    objective: Literal["information", "refund", "replacement"]
    evidence_ids: Annotated[list[Annotated[str, StringConstraints(pattern=r"^e[0-9]+$", max_length=5)]], Field(max_length=10)] = Field(default_factory=list)
    clarification: Literal["order", "payment", "item", "amount", "quantity", "request"] | None = None
