"""Internal append-only audit event writer and customer-scoped query service."""

import json
from uuid import UUID, uuid4

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.app.audit.contracts import (
    AuditEventView, ExecutionAuditHistory, ExecutionSummary, TrustedAuditCaller, VerificationView,
)
from backend.app.db.base import utc_now
from backend.app.db.session import Database
from backend.app.models import AgentExecution, ApprovalRequestRecord, ExecutionAuditEvent, VerificationRecord
from backend.app.services.transactions import acquire_sqlite_writer


_SENSITIVE_KEYS = {
    "api_key", "authorization", "secret", "token", "prompt", "chain_of_thought", "reasoning",
    "customer_request", "request", "arguments", "raw_arguments", "email", "phone", "excerpt",
    "raw_output", "message_content", "content",
}
_EVENT_TYPES = {
    "EXECUTION_STARTED", "TOOL_PROPOSED", "TOOL_AUTHORIZED", "TOOL_REJECTED", "TOOL_RESULT",
    "POLICY_EVIDENCE_RETRIEVED", "APPROVAL_REQUESTED", "APPROVAL_GRANTED", "APPROVAL_REJECTED",
    "APPROVAL_EXPIRED", "APPROVAL_CANCELLED", "OPERATION_ATTEMPTED", "OPERATION_COMMITTED",
    "RETRY_SCHEDULED", "RECOVERY_ATTEMPTED", "CHECKPOINT_RESTORED", "VERIFICATION_PERFORMED",
    "EXECUTION_COMPLETED", "EXECUTION_ESCALATED", "EXECUTION_FAILED", "EXECUTION_CANCELLED",
}


def _safe_value(value, depth: int = 0):
    if depth > 5:
        return "[omitted]"
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, str):
        return value[:500]
    if isinstance(value, (list, tuple)):
        return [_safe_value(item, depth + 1) for item in value[:100]]
    if isinstance(value, dict):
        return {
            str(key)[:64]: _safe_value(item, depth + 1)
            for key, item in list(value.items())[:100]
            if not _is_sensitive_key(str(key))
        }
    return str(value)[:200]


def _is_sensitive_key(key: str) -> bool:
    normalized = key.lower().replace("-", "_")
    return normalized in _SENSITIVE_KEYS or any(fragment in normalized for fragment in (
        "api_key", "apikey", "authorization", "secret", "token", "prompt", "chain_of_thought",
        "reasoning", "customer_request", "arguments", "email", "phone", "excerpt", "raw_output",
        "message_content", "content",
    ))


def _event_view(row: ExecutionAuditEvent) -> AuditEventView:
    return AuditEventView(
        event_id=row.id, execution_id=row.execution_id, sequence_number=row.sequence_number,
        event_type=row.event_type, actor_category=row.actor_category,
        metadata=json.loads(row.metadata_json), correlation_id=row.correlation_id,
        operation_id=row.operation_id, occurred_at=row.occurred_at,
    )


def _verification_view(row: VerificationRecord) -> VerificationView:
    return VerificationView(
        verification_id=row.id, execution_id=row.execution_id, operation_id=row.operation_id,
        verification_type=row.verification_type, status=row.status,
        evidence=json.loads(row.evidence_json), reason_code=row.reason_code,
        policy_references=json.loads(row.policy_references_json),
        approval_references=json.loads(row.approval_references_json),
        attempt_number=row.attempt_number, verified_at=row.verified_at,
    )


class AuditService:
    """Append events through insert-only application methods."""

    def __init__(self, database: Database) -> None:
        self.database = database

    @staticmethod
    def append_in_session(
        session: Session, *, execution_id: UUID, event_type: str, actor_category: str,
        metadata: dict | None = None, correlation_id: UUID | None = None,
        operation_id: UUID | None = None, event_key: str | None = None,
    ) -> ExecutionAuditEvent:
        if event_type not in _EVENT_TYPES:
            raise ValueError("Unsupported audit event type.")
        if actor_category not in {"system", "agent", "tool", "approver", "application"}:
            raise ValueError("Unsupported audit actor category.")
        acquire_sqlite_writer(session, ExecutionAuditEvent.__table__)
        if event_key:
            existing = session.scalar(select(ExecutionAuditEvent).where(
                ExecutionAuditEvent.execution_id == execution_id,
                ExecutionAuditEvent.event_key == event_key,
            ))
            if existing is not None:
                return existing
        sequence = session.scalar(select(func.max(ExecutionAuditEvent.sequence_number)).where(
            ExecutionAuditEvent.execution_id == execution_id,
        )) or 0
        row = ExecutionAuditEvent(
            execution_id=execution_id, sequence_number=sequence + 1,
            event_type=event_type, actor_category=actor_category,
            event_key=event_key,
            metadata_json=json.dumps(_safe_value(metadata or {}), sort_keys=True, separators=(",", ":")),
            correlation_id=correlation_id, operation_id=operation_id, occurred_at=utc_now(),
        )
        session.add(row)
        session.flush()
        return row

    def append(self, *, execution_id: UUID, event_type: str, actor_category: str,
               metadata: dict | None = None, correlation_id: UUID | None = None,
               operation_id: UUID | None = None, event_key: str | None = None) -> AuditEventView:
        with self.database.session() as session, session.begin():
            row = self.append_in_session(
                session, execution_id=execution_id, event_type=event_type, actor_category=actor_category,
                metadata=metadata, correlation_id=correlation_id, operation_id=operation_id,
                event_key=event_key,
            )
            return _event_view(row)


class AuditQueryService:
    """Expose Stage 8-ready history contracts while enforcing customer ownership."""

    def __init__(self, database: Database) -> None:
        self.database = database

    def get_execution_history(self, execution_id: UUID, *, caller: TrustedAuditCaller) -> ExecutionAuditHistory | None:
        with self.database.session() as session:
            execution = session.scalar(select(AgentExecution).where(
                AgentExecution.id == execution_id, AgentExecution.customer_id == caller.customer_id,
            ))
            if execution is None:
                return None
            event_rows = list(session.scalars(select(ExecutionAuditEvent).where(
                ExecutionAuditEvent.execution_id == execution_id,
            ).order_by(ExecutionAuditEvent.sequence_number)))
            approvals = list(session.scalars(select(ApprovalRequestRecord).where(
                ApprovalRequestRecord.execution_id == execution_id,
                ApprovalRequestRecord.customer_id == caller.customer_id,
            ).order_by(ApprovalRequestRecord.created_at)))
            verification_rows = list(session.scalars(select(VerificationRecord).where(
                VerificationRecord.execution_id == execution_id,
                VerificationRecord.customer_id == caller.customer_id,
            ).order_by(VerificationRecord.verified_at, VerificationRecord.attempt_number)))

            timeline = [_event_view(row) for row in event_rows]
            policy_refs = []
            for event in timeline:
                refs = event.metadata.get("policy_references", [])
                for ref in refs:
                    if ref not in policy_refs:
                        policy_refs.append(ref)
            approval_views = [{
                "approval_id": row.id, "operation": row.operation, "status": row.status,
                "created_at": row.created_at, "expires_at": row.expires_at,
                "decision_at": row.decision_at, "trusted_approver_id": row.trusted_approver_id,
                "policy_evidence_references": json.loads(row.policy_evidence_refs_json),
                "payload": json.loads(row.canonical_payload_json),
            } for row in approvals]
            summary = ExecutionSummary(
                execution_id=execution.id, customer_id=execution.customer_id, status=execution.status,
                current_step=execution.current_step,
                iterations=execution.iterations, tool_calls=execution.tool_calls,
                retry_count=execution.retry_count, created_at=execution.created_at, updated_at=execution.updated_at,
            )
            return ExecutionAuditHistory(
                summary=summary, timeline=timeline,
                tool_invocations=[event for event in timeline if event.event_type in {
                    "TOOL_PROPOSED", "TOOL_AUTHORIZED", "TOOL_REJECTED", "TOOL_RESULT",
                    "OPERATION_ATTEMPTED", "OPERATION_COMMITTED",
                }],
                policy_evidence_references=policy_refs, approvals=approval_views,
                recovery_attempts=[event for event in timeline if event.event_type in {
                    "RETRY_SCHEDULED", "RECOVERY_ATTEMPTED", "CHECKPOINT_RESTORED",
                }],
                verification_results=[_verification_view(row) for row in verification_rows],
                final_status=execution.status,
            )
