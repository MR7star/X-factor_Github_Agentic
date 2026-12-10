from time import monotonic
from typing import TypedDict
from uuid import UUID, uuid4

from backend.app.agent.contracts import (
    AgentError, ApprovalRequest, ExecutionEvent, ExecutionStatus, FinishProposal, Objective,
    ToolObservation, TrustedCustomerContext,
)
from backend.app.agent.provider import ProposedCall
from backend.app.agent.tool_execution import MutationReceipt, PreparedCall


class AgentState(TypedDict):
    execution_id: UUID
    customer_request: str
    context: TrustedCustomerContext
    messages: list[dict]
    objective: Objective
    proposed_calls: tuple[ProposedCall, ...]
    prepared_calls: tuple[PreparedCall, ...]
    observations: list[ToolObservation]
    receipts: dict[str, MutationReceipt]
    failures: set[str]
    history: list[ExecutionEvent]
    errors: list[AgentError]
    iterations: int
    tool_calls: int
    deadline: float
    status: ExecutionStatus
    finish: FinishProposal | None
    approval_request: ApprovalRequest | None
    approval_id: UUID | None
    pending_call_index: int
    retry_counts: dict[str, int]
    retry_count: int
    recovery_attempts: int
    classifications: list[dict]
    escalation_reason: str | None
    final_response: str
    verification_results: list[dict]


def initialize_state(request: str, context: TrustedCustomerContext, timeout: float) -> AgentState:
    return AgentState(
        execution_id=uuid4(), customer_request=request, context=context, messages=[],
        objective=Objective.UNDERSTAND_REQUEST, proposed_calls=(), prepared_calls=(),
        observations=[], receipts={}, failures=set(), history=[], errors=[], iterations=0,
        tool_calls=0, deadline=monotonic() + timeout, status=ExecutionStatus.RUNNING,
        finish=None, approval_request=None, final_response="",
        approval_id=None, pending_call_index=0, retry_counts={}, retry_count=0,
        recovery_attempts=0, classifications=[], escalation_reason=None, verification_results=[],
    )
