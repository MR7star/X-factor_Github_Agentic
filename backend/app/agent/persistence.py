"""Versioned JSON checkpoint persistence for safe, restartable LangGraph execution."""

import json
from contextlib import contextmanager
from time import monotonic
from typing import Any
from uuid import UUID

from pydantic import TypeAdapter, ValidationError
from sqlalchemy import select, update

from backend.app.agent.authorization import MutationGrant
from backend.app.agent.contracts import (
    AgentError, ApprovalRequest, ExecutionEvent, ExecutionStatus, FinishProposal, Objective,
    ToolObservation, TrustedCustomerContext,
)
from backend.app.agent.provider import ProposedCall
from backend.app.agent.state import AgentState, initialize_state
from backend.app.agent.tool_execution import MutationReceipt, prepare_call
from backend.app.db.base import utc_now
from backend.app.db.session import Database, create_session_factory
from backend.app.models import AgentExecution
from backend.app.audit.service import AuditService


CHECKPOINT_VERSION = 1
MAX_CHECKPOINT_BYTES = 2_000_000
OBSERVATIONS = TypeAdapter(list[ToolObservation])
EVENTS = TypeAdapter(list[ExecutionEvent])
ERRORS = TypeAdapter(list[AgentError])


class InvalidCheckpoint(ValueError):
    pass


class ConcurrentExecution(RuntimeError):
    pass


def checkpoint_payload(state: AgentState) -> dict[str, Any]:
    return {
        "version": CHECKPOINT_VERSION,
        "execution_id": str(state["execution_id"]),
        "customer_request": state["customer_request"],
        # Grants are ephemeral authorization material and are rebuilt from trusted records
        # when resuming an approval. Persist only the customer/execution binding.
        "context": {
            "customer_id": str(state["context"].customer_id),
            "execution_id": str(state["execution_id"]),
        },
        "messages": state["messages"],
        "objective": state["objective"].value,
        "proposed_calls": [call.__dict__ for call in state["proposed_calls"]],
        "pending_call_index": state["pending_call_index"],
        "observations": [observation.model_dump(mode="json") for observation in state["observations"]],
        "receipts": {
            key: {"operation_id": str(receipt.operation_id),
                  "grant": {"request": receipt.grant.request.model_dump(mode="json"), "key": receipt.grant.key}}
            for key, receipt in state["receipts"].items()
        },
        "failures": sorted(state["failures"]),
        "history": [event.model_dump(mode="json") for event in state["history"]],
        "errors": [error.model_dump(mode="json") for error in state["errors"]],
        "iterations": state["iterations"],
        "tool_calls": state["tool_calls"],
        "retry_counts": state["retry_counts"],
        "retry_count": state["retry_count"],
        "recovery_attempts": state["recovery_attempts"],
        "classifications": state["classifications"],
        "status": state["status"].value,
        "finish": state["finish"].model_dump(mode="json") if state["finish"] else None,
        "approval_request": state["approval_request"].model_dump(mode="json") if state["approval_request"] else None,
        "approval_id": str(state["approval_id"]) if state["approval_id"] else None,
        "escalation_reason": state["escalation_reason"],
        "final_response": state["final_response"],
        "verification_results": state.get("verification_results", []),
    }


def restore_checkpoint(raw: str, *, execution_id: UUID, timeout_seconds: float) -> AgentState:
    try:
        if len(raw.encode("utf-8")) > MAX_CHECKPOINT_BYTES:
            raise InvalidCheckpoint("Checkpoint exceeds the supported size.")
        data = json.loads(raw)
        if not isinstance(data, dict) or data.get("version") != CHECKPOINT_VERSION:
            raise InvalidCheckpoint("Checkpoint version is not supported.")
        if UUID(data["execution_id"]) != execution_id:
            raise InvalidCheckpoint("Checkpoint execution identifier does not match its record.")
        context = TrustedCustomerContext.model_validate(data["context"])
        if len(data["customer_request"]) > 4000 or not isinstance(data["messages"], list):
            raise InvalidCheckpoint("Checkpoint request or messages are invalid.")
        proposed = tuple(ProposedCall(**item) for item in data["proposed_calls"])
        index = data["pending_call_index"]
        if type(index) is not int or index < 0 or index > len(proposed):
            raise InvalidCheckpoint("Checkpoint call position is invalid.")
        state = initialize_state(data["customer_request"], context, timeout_seconds)
        state.update({
            "execution_id": execution_id,
            "messages": data["messages"],
            "objective": Objective(data["objective"]),
            "proposed_calls": proposed,
            "prepared_calls": tuple(prepare_call(call) for call in proposed),
            "pending_call_index": index,
            "observations": OBSERVATIONS.validate_python(data["observations"]),
            "history": EVENTS.validate_python(data["history"]),
            "errors": ERRORS.validate_python(data["errors"]),
            "failures": set(data["failures"]),
            "iterations": _counter(data["iterations"]),
            "tool_calls": _counter(data["tool_calls"]),
            "retry_counts": _counter_map(data["retry_counts"]),
            "retry_count": _counter(data["retry_count"]),
            "recovery_attempts": _counter(data["recovery_attempts"]),
            "classifications": data["classifications"],
            "status": ExecutionStatus(data["status"]),
            "finish": FinishProposal.model_validate(data["finish"]) if data["finish"] else None,
            "approval_request": ApprovalRequest.model_validate(data["approval_request"]) if data["approval_request"] else None,
            "approval_id": UUID(data["approval_id"]) if data["approval_id"] else None,
            "escalation_reason": data["escalation_reason"],
            "final_response": data["final_response"],
            "verification_results": data.get("verification_results", []),
        })
        receipts = {}
        for key, value in data["receipts"].items():
            grant_data = value["grant"]
            receipts[key] = MutationReceipt(
                operation_id=UUID(value["operation_id"]),
                grant=MutationGrant(ApprovalRequest.model_validate(grant_data["request"]), grant_data["key"]),
            )
        state["receipts"] = receipts
        return state
    except InvalidCheckpoint:
        raise
    except (KeyError, TypeError, ValueError, ValidationError, json.JSONDecodeError) as exc:
        raise InvalidCheckpoint("Persisted execution checkpoint is invalid.") from exc


def _counter(value: Any) -> int:
    if type(value) is not int or value < 0 or value > 1_000_000:
        raise InvalidCheckpoint("Persisted execution counter is invalid.")
    return value


def _counter_map(value: Any) -> dict[str, int]:
    if not isinstance(value, dict) or len(value) > 1000:
        raise InvalidCheckpoint("Persisted retry counters are invalid.")
    return {str(key): _counter(number) for key, number in value.items()}


class ExecutionRepository:
    def __init__(self, database: Database) -> None:
        self.database = database

    @contextmanager
    def _write_session(self, timeout_seconds: float):
        with self.database.engine.connect() as connection:
            driver = connection.connection.driver_connection
            cursor = driver.execute("PRAGMA busy_timeout")
            original_timeout = cursor.fetchone()[0]
            cursor.close()
            budget = min(original_timeout, max(1, int(max(0.001, timeout_seconds) * 1000)))
            driver.execute(f"PRAGMA busy_timeout = {budget}").close()
            try:
                with create_session_factory(connection).begin() as session:
                    yield session
            finally:
                if not connection.invalidated:
                    driver.execute(f"PRAGMA busy_timeout = {original_timeout}").close()

    def create(self, state: AgentState, *, remaining_seconds: float,
               initiated_by_user_id: UUID | None = None, submission_key: str | None = None,
               provider_identity: dict[str, str] | None = None) -> None:
        payload = json.dumps(checkpoint_payload(state), separators=(",", ":"), ensure_ascii=True)
        with self._write_session(remaining_seconds) as session:
            session.add(AgentExecution(
                id=state["execution_id"], customer_id=state["context"].customer_id,
                initiated_by_user_id=initiated_by_user_id,
                submission_key=submission_key,
                status=state["status"].value, original_request=state["customer_request"],
                checkpoint_json=payload, remaining_seconds=max(0.0, remaining_seconds),
                **(provider_identity or {}),
            ))
            session.flush()
            AuditService.append_in_session(
                session, execution_id=state["execution_id"], event_type="EXECUTION_STARTED",
                actor_category="application", metadata={"customer_id": str(state["context"].customer_id)},
                event_key="execution-started",
            )

    def save(self, state: AgentState, *, step: str, remaining_seconds: float) -> None:
        payload = json.dumps(checkpoint_payload(state), separators=(",", ":"), ensure_ascii=True)
        with self._write_session(remaining_seconds) as session:
            row = session.scalar(select(AgentExecution).where(AgentExecution.id == state["execution_id"]))
            if row is None:
                raise LookupError("Agent execution was not found.")
            result = session.execute(update(AgentExecution).where(
                AgentExecution.id == row.id, AgentExecution.state_version == row.state_version,
            ).values(
                checkpoint_json=payload, current_step=step,
                status=("RUNNING" if state["status"].value == "REQUIRES_APPROVAL" else state["status"].value),
                iterations=state["iterations"], tool_calls=state["tool_calls"], retry_count=state["retry_count"],
                retry_counters_json=json.dumps(state["retry_counts"], sort_keys=True),
                logical_operation_ids_json=json.dumps(sorted({
                    str(receipt.operation_id) for receipt in state["receipts"].values()
                })),
                pending_approval_id=(state["approval_id"] if state["status"] == ExecutionStatus.RUNNING else None),
                remaining_seconds=max(0.0, remaining_seconds), state_version=row.state_version + 1,
                updated_at=utc_now(),
            ))
            if result.rowcount != 1:
                raise ConcurrentExecution("Execution checkpoint was updated by another worker.")
            if step == "terminal":
                event_type = {
                    ExecutionStatus.COMPLETED: "EXECUTION_COMPLETED",
                    ExecutionStatus.ESCALATED: "EXECUTION_ESCALATED",
                    ExecutionStatus.CANCELLED: "EXECUTION_CANCELLED",
                    ExecutionStatus.FAILED: "EXECUTION_FAILED",
                }.get(state["status"])
                if event_type:
                    AuditService.append_in_session(
                        session, execution_id=state["execution_id"], event_type=event_type,
                        actor_category="system", metadata={"status": state["status"].value},
                        event_key=f"execution-terminal:{state['status'].value}",
                    )

    def load(self, execution_id: UUID) -> AgentExecution | None:
        with self.database.session() as session:
            return session.scalar(select(AgentExecution).where(AgentExecution.id == execution_id))
