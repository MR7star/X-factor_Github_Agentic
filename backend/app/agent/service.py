"""Application service for durable autonomous executions and trusted approvals."""

from time import monotonic
from uuid import UUID, uuid4
from math import ceil

from langsmith import tracing_context
from sqlalchemy.exc import SQLAlchemyError

from backend.app.agent.approvals import (
    ApprovalService, ApprovalView, TrustedApproverContext,
)
from backend.app.agent.contracts import (
    AgentError, AgentResult, ExecutionStatus, RefundApproval,
    ReplacementApproval, TrustedCustomerContext,
)
from backend.app.agent.database import DeadlineReached
from backend.app.agent.graph import build_graph
from backend.app.agent.nodes import AgentNodes
from backend.app.agent.persistence import ExecutionRepository, restore_checkpoint
from backend.app.agent.provider import ModelProvider
from backend.app.agent.state import initialize_state
from backend.app.agent.tool_execution import ToolExecutor
from backend.app.core.config import Settings
from backend.app.db.session import Database
from backend.app.audit.service import AuditService
from backend.app.providers import build_agent_provider


class AgentService:
    """Execute bounded runs with durable checkpoints and app supplied identity."""

    def __init__(self, settings: Settings, database: Database, provider: ModelProvider | None = None,
                 *, policy_provider=None, tool_executor: ToolExecutor | None = None) -> None:
        self.settings = settings
        self.database = database
        self.repository = ExecutionRepository(database)
        self.approvals = ApprovalService(
            database, expiry_minutes=settings.APPROVAL_EXPIRY_MINUTES,
            resume_lease_seconds=max(60, ceil(settings.AGENT_TIMEOUT_SECONDS) + 5),
        )
        model = provider if provider is not None else build_agent_provider(settings)
        self.agent_provider = model
        self.embedding_provider = policy_provider or (tool_executor.policy_provider if tool_executor else None)
        executor = tool_executor or ToolExecutor(database, settings=settings, policy_provider=policy_provider)
        self.executor = executor
        nodes = AgentNodes(
            settings, model, executor, repository=self.repository,
        )
        self._graph = build_graph(nodes)

    async def run(self, request: str, *, trusted_context: TrustedCustomerContext,
                  initiated_by_user_id: UUID | None = None, submission_key: str | None = None) -> AgentResult:
        state = initialize_state(request, trusted_context, self.settings.AGENT_TIMEOUT_SECONDS)
        context = trusted_context.model_copy(update={"execution_id": state["execution_id"]})
        state["context"] = context
        try:
            if not self.executor.customer_exists(context.customer_id, state["deadline"]):
                state["status"] = ExecutionStatus.FAILED
                state["errors"].append(AgentError(
                    code="CUSTOMER_UNAVAILABLE", message="The trusted customer is unavailable.",
                ))
                state["final_response"] = "The requested outcome could not be completed."
                return self._result(state)
        except DeadlineReached:
            state["status"] = ExecutionStatus.LIMIT_REACHED
            state["errors"].append(AgentError(code="TIME_LIMIT", message="The execution deadline elapsed."))
            state["final_response"] = "The run reached an execution limit before verifying the requested outcome."
            return self._result(state)
        try:
            if initiated_by_user_id is None and submission_key is None:
                self.repository.create(state, remaining_seconds=self.settings.AGENT_TIMEOUT_SECONDS,
                                       provider_identity=self._provider_identity())
            else:
                self.repository.create(state, remaining_seconds=self.settings.AGENT_TIMEOUT_SECONDS,
                                       initiated_by_user_id=initiated_by_user_id, submission_key=submission_key,
                                       provider_identity=self._provider_identity())
        except SQLAlchemyError:
            if monotonic() < state["deadline"]:
                raise
            state["status"] = ExecutionStatus.LIMIT_REACHED
            state["errors"].append(AgentError(code="TIME_LIMIT", message="The execution deadline elapsed."))
            state["final_response"] = "The run reached an execution limit before verifying the requested outcome."
            return self._result(state)
        self.approvals.record_preapproved(state["execution_id"], context)
        with tracing_context(enabled=False, parent=False):
            state = await self._graph.ainvoke(
                state, config={"recursion_limit": 4 * self.settings.AGENT_MAX_ITERATIONS + 10},
            )
        if state["status"] == ExecutionStatus.REQUIRES_APPROVAL:
            view = self.approvals.create_for_execution(
                state, remaining_seconds=max(0.0, state["deadline"] - monotonic()),
            )
            state["approval_id"] = view.approval_id
        else:
            self.repository.save(state, step="terminal", remaining_seconds=max(0.0, state["deadline"] - monotonic()))
        return self._result(state)

    async def resume_approved(self, approval_id: UUID, *, trusted_context: TrustedCustomerContext) -> AgentResult:
        """Resume only the exact operation approved by an internal trusted caller."""
        approval, execution, lease_token = self.approvals.claim_resume(
            approval_id, context=trusted_context,
        )
        remaining = max(0.0, execution.remaining_seconds)
        try:
            state = restore_checkpoint(
                execution.checkpoint_json, execution_id=execution.id,
                timeout_seconds=max(0.001, remaining),
            )
            self._ensure_provider_compatible(execution)
            if state["context"].customer_id != trusted_context.customer_id:
                raise ValueError("Execution customer does not match the trusted context.")
            AuditService(self.database).append(
                execution_id=execution.id, event_type="CHECKPOINT_RESTORED", actor_category="application",
                event_key=f"checkpoint-restored:{uuid4()}", metadata={"mode": "approval_resume"},
            )
            state["context"] = self._context_for_approval(
                state["context"], approval, execution.id,
            )
            state["deadline"] = monotonic() + remaining
            state["status"] = ExecutionStatus.RUNNING
            state["approval_id"] = approval_id
            with tracing_context(enabled=False, parent=False):
                state = await self._graph.ainvoke(
                    state, config={"recursion_limit": 4 * self.settings.AGENT_MAX_ITERATIONS + 10},
                )
            if state["status"] == ExecutionStatus.REQUIRES_APPROVAL:
                view = self.approvals.create_for_execution(
                    state, remaining_seconds=max(0.0, state["deadline"] - monotonic()),
                )
                state["approval_id"] = view.approval_id
            else:
                self.approvals.complete_resume(
                    execution.id, lease_token=lease_token, state=state, status=state["status"],
                    remaining_seconds=max(0.0, state["deadline"] - monotonic()),
                )
            return self._result(state)
        except Exception:
            self.approvals.release_resume(execution.id, lease_token=lease_token)
            raise

    @staticmethod
    def _context_for_approval(context: TrustedCustomerContext, approval, execution_id: UUID):
        payload = approval.canonical_payload_json
        import json
        data = json.loads(payload)
        if approval.operation == "process_refund":
            grant = RefundApproval(
                approval_id=approval.id, payment_id=UUID(data["resource_id"]), amount=data["amount"],
            )
            return context.model_copy(update={
                "execution_id": execution_id, "refund_approvals": (grant,), "replacement_approvals": (),
            })
        grant = ReplacementApproval(
            approval_id=approval.id, order_item_id=UUID(data["resource_id"]), quantity=data["quantity"],
        )
        return context.model_copy(update={
            "execution_id": execution_id, "refund_approvals": (), "replacement_approvals": (grant,),
        })

    def approve(self, approval_id: UUID, *, caller: TrustedApproverContext, reason: str = "") -> ApprovalView:
        return self.approvals.approve(approval_id, caller=caller, reason=reason)

    def reject(self, approval_id: UUID, *, caller: TrustedApproverContext, reason: str) -> ApprovalView:
        return self.approvals.reject(approval_id, caller=caller, reason=reason)

    def approval_status(self, approval_id: UUID, *, customer_id: UUID) -> ApprovalView | None:
        return self.approvals.get_status(approval_id, customer_id=customer_id)

    def list_pending_approvals(self, *, customer_id: UUID) -> list[ApprovalView]:
        return self.approvals.list_pending(customer_id=customer_id)

    def cancel(self, execution_id: UUID, *, trusted_context: TrustedCustomerContext) -> bool:
        return self.approvals.cancel(execution_id, context=trusted_context)

    async def recover_interrupted(self, execution_id: UUID, *, trusted_context: TrustedCustomerContext) -> AgentResult:
        """Restore an expired in-flight checkpoint for a caller-controlled retry."""
        row, lease_token = self.approvals.claim_interrupted(execution_id, context=trusted_context)
        try:
            if row.pending_approval_id is not None:
                raise ValueError("Resume this execution through its pending approval identifier.")
            state = restore_checkpoint(
                row.checkpoint_json, execution_id=execution_id,
                timeout_seconds=max(0.001, row.remaining_seconds),
            )
            self._ensure_provider_compatible(row)
            if state["context"].customer_id != trusted_context.customer_id:
                raise ValueError("Execution customer does not match the trusted context.")
            AuditService(self.database).append(
                execution_id=execution_id, event_type="CHECKPOINT_RESTORED", actor_category="application",
                event_key=f"checkpoint-restored:{uuid4()}", metadata={"mode": "interrupted_recovery"},
            )
            state["context"] = trusted_context.model_copy(update={"execution_id": execution_id})
            state["deadline"] = monotonic() + row.remaining_seconds
            with tracing_context(enabled=False, parent=False):
                state = await self._graph.ainvoke(
                    state, config={"recursion_limit": 4 * self.settings.AGENT_MAX_ITERATIONS + 10},
                )
            if state["status"] == ExecutionStatus.REQUIRES_APPROVAL:
                view = self.approvals.create_for_execution(
                    state, remaining_seconds=max(0.0, state["deadline"] - monotonic()),
                )
                state["approval_id"] = view.approval_id
            else:
                self.approvals.complete_resume(
                    execution_id, lease_token=lease_token, state=state, status=state["status"],
                    remaining_seconds=max(0.0, state["deadline"] - monotonic()),
                )
            return self._result(state)
        except Exception:
            self.approvals.release_resume(execution_id, lease_token=lease_token)
            raise

    @staticmethod
    def _identity(provider, *, default: str = "none") -> tuple[str, str]:
        if provider is None:
            return default, default
        return (str(getattr(provider, "provider_id", type(provider).__name__.lower()))[:32],
                str(getattr(provider, "model", type(provider).__name__))[:128])

    def _provider_identity(self) -> dict[str, str]:
        ai_provider, ai_model = self._identity(self.agent_provider)
        embedding_provider, identity = self._identity(self.embedding_provider)
        if self.embedding_provider is not None:
            identity = str(getattr(self.embedding_provider, "identity", identity))[:160]
        return {"ai_provider": ai_provider, "ai_model": ai_model,
                "embedding_provider": embedding_provider, "embedding_identity": identity}

    def _ensure_provider_compatible(self, execution) -> None:
        expected = self._provider_identity()
        actual = {key: getattr(execution, key, "legacy") for key in expected}
        if actual != expected:
            raise ValueError("The execution checkpoint provider configuration does not match the configured providers.")

    @staticmethod
    def _result(state) -> AgentResult:
        return AgentResult(
            execution_id=state["execution_id"], status=state["status"], objective=state["objective"],
            final_response=state["final_response"], iterations=state["iterations"], tool_calls=state["tool_calls"],
            history=state["history"], observations=state["observations"], errors=state["errors"],
            approval_request=state["approval_request"], approval_id=state["approval_id"],
            escalation_reason=state["escalation_reason"],
            verification_results=state.get("verification_results", []),
        )
