"""Trusted internal approval lifecycle. No public HTTP approval route is registered."""

from datetime import UTC, datetime, timedelta
import hashlib
import json
from uuid import UUID, uuid4

from pydantic import BaseModel
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from backend.app.agent.contracts import ApprovalRequest, ExecutionStatus, RefundApproval, ReplacementApproval, TrustedCustomerContext
from backend.app.db.base import utc_now
from backend.app.db.session import Database
from backend.app.models import AgentExecution, AppUser, ApprovalRequestRecord
from backend.app.models.auth import user_customer_scopes
from backend.app.audit.service import AuditService
from backend.app.services.transactions import acquire_sqlite_writer


class ApprovalWorkflowError(RuntimeError):
    pass


class InvalidApprovalTransition(ApprovalWorkflowError):
    pass


class ApprovalAccessLost(ApprovalWorkflowError):
    pass


class ApprovalExpired(ApprovalWorkflowError):
    pass


class ConcurrentResume(ApprovalWorkflowError):
    pass


class TrustedApproverContext(BaseModel):
    """Identity supplied only by the trusted internal approval caller."""

    approver_id: str
    app_user_id: UUID | None = None


class ApprovalView(BaseModel):
    approval_id: UUID
    execution_id: UUID
    customer_id: UUID
    operation: str
    payload: dict
    policy_evidence_refs: list[dict]
    status: str
    created_at: datetime
    expires_at: datetime
    decision_at: datetime | None
    trusted_approver_id: str | None
    decision_reason: str | None
    consumed_at: datetime | None
    consumption_reference: UUID | None


def canonical_payload(request: ApprovalRequest) -> dict:
    payload = {"operation": request.operation, "resource_id": str(request.resource_id)}
    if request.operation == "process_refund":
        if request.amount is None or request.quantity is not None:
            raise ValueError("Refund approval requires exactly one amount.")
        payload["amount"] = format(request.amount, ".2f")
    elif request.operation == "process_replacement":
        if request.quantity is None or request.amount is not None:
            raise ValueError("Replacement approval requires exactly one quantity.")
        payload["quantity"] = request.quantity
    return payload


def payload_hash(execution_id: UUID, customer_id: UUID, payload: dict) -> str:
    material = json.dumps({"execution_id": str(execution_id), "customer_id": str(customer_id),
                           "payload": payload}, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(material.encode()).hexdigest()


def _view(row: ApprovalRequestRecord) -> ApprovalView:
    return ApprovalView(
        approval_id=row.id, execution_id=row.execution_id, customer_id=row.customer_id,
        operation=row.operation, payload=json.loads(row.canonical_payload_json),
        policy_evidence_refs=json.loads(row.policy_evidence_refs_json), status=row.status,
        created_at=row.created_at, expires_at=row.expires_at, decision_at=row.decision_at,
        trusted_approver_id=row.trusted_approver_id, decision_reason=row.decision_reason,
        consumed_at=row.consumed_at, consumption_reference=row.consumption_reference,
    )


def _escalate_execution(execution: AgentExecution, *, reason: str, message: str, now: datetime) -> None:
    execution.status = ExecutionStatus.ESCALATED.value
    execution.pending_approval_id = None
    execution.resume_lease_token = None
    execution.resume_lease_expires_at = None
    execution.updated_at = now
    try:
        checkpoint = json.loads(execution.checkpoint_json)
        checkpoint["status"] = ExecutionStatus.ESCALATED.value
        checkpoint["escalation_reason"] = reason
        checkpoint["final_response"] = message
        execution.checkpoint_json = json.dumps(checkpoint, separators=(",", ":"))
    except (TypeError, json.JSONDecodeError):
        pass


def _policy_refs(state) -> list[dict]:
    refs = []
    for observation in state["observations"]:
        if observation.tool != "search_enterprise_policy" or not observation.success or not observation.data:
            continue
        for result in observation.data.get("results", []):
            ref = {key: result[key] for key in ("policy_identifier", "version", "section_identifier", "chunk_identifier")
                   if key in result}
            if ref and ref not in refs:
                refs.append(ref)
    return refs


class ApprovalService:
    def __init__(self, database: Database, *, expiry_minutes: int = 60, resume_lease_seconds: int = 60) -> None:
        self.database = database
        self.expiry_minutes = expiry_minutes
        self.resume_lease_seconds = resume_lease_seconds

    def create_for_execution(self, state, *, remaining_seconds: float) -> ApprovalView:
        from backend.app.agent.persistence import checkpoint_payload
        request = state["approval_request"]
        if request is None:
            raise ValueError("An approval request is required.")
        payload = canonical_payload(request)
        digest = payload_hash(state["execution_id"], state["context"].customer_id, payload)
        now = utc_now()
        with self.database.session() as session, session.begin():
            acquire_sqlite_writer(session, ApprovalRequestRecord.__table__)
            existing = session.scalar(select(ApprovalRequestRecord).where(
                ApprovalRequestRecord.execution_id == state["execution_id"],
                ApprovalRequestRecord.payload_hash == digest,
                ApprovalRequestRecord.status == "PENDING",
            ))
            if existing is not None and existing.expires_at > now:
                row = existing
            else:
                if existing is not None:
                    existing.status = "EXPIRED"
                    existing.decision_at = now
                    existing.decision_reason = "Approval expired before request replay."
                    AuditService.append_in_session(
                        session, execution_id=state["execution_id"], event_type="APPROVAL_EXPIRED",
                        actor_category="system", metadata={"approval_id": str(existing.id)},
                        event_key=f"approval-expired:{existing.id}",
                    )
                row = ApprovalRequestRecord(
                    id=uuid4(), execution_id=state["execution_id"], customer_id=state["context"].customer_id,
                    operation=request.operation, canonical_payload_json=json.dumps(payload, sort_keys=True),
                    payload_hash=digest, policy_evidence_refs_json=json.dumps(_policy_refs(state), sort_keys=True),
                    status="PENDING", expires_at=now + timedelta(minutes=self.expiry_minutes),
                )
                session.add(row)
                session.flush()
            state["approval_id"] = row.id
            execution = session.scalar(select(AgentExecution).where(AgentExecution.id == state["execution_id"]))
            if execution is None:
                raise LookupError("Agent execution was not found.")
            execution.status = "PAUSED_FOR_APPROVAL"
            execution.pending_approval_id = row.id
            execution.checkpoint_json = json.dumps(checkpoint_payload(state), separators=(",", ":"))
            execution.remaining_seconds = max(0.0, remaining_seconds)
            execution.current_step = "await_approval"
            execution.resume_lease_token = None
            execution.resume_lease_expires_at = None
            execution.state_version += 1
            execution.updated_at = now
            AuditService.append_in_session(
                session, execution_id=state["execution_id"], event_type="APPROVAL_REQUESTED",
                actor_category="agent", metadata={"approval_id": str(row.id), "operation": request.operation},
                event_key=f"approval-requested:{row.id}",
            )
            return _view(row)

    def record_preapproved(self, execution_id: UUID, context: TrustedCustomerContext) -> None:
        """Persist exact grants provided by trusted application code before a graph can use them."""
        grants = [
            (grant.approval_id, ApprovalRequest(operation="process_refund", resource_id=grant.payment_id,
                                                amount=grant.amount))
            for grant in context.refund_approvals
        ]
        grants.extend(
            (grant.approval_id, ApprovalRequest(operation="process_replacement", resource_id=grant.order_item_id,
                                                quantity=grant.quantity))
            for grant in context.replacement_approvals
        )
        if not grants:
            return
        now = utc_now()
        with self.database.session() as session, session.begin():
            acquire_sqlite_writer(session, ApprovalRequestRecord.__table__)
            for source_grant_id, request in grants:
                payload = canonical_payload(request)
                digest = payload_hash(execution_id, context.customer_id, payload)
                existing = session.scalar(select(ApprovalRequestRecord).where(
                    ApprovalRequestRecord.execution_id == execution_id,
                    ApprovalRequestRecord.customer_id == context.customer_id,
                    ApprovalRequestRecord.source_grant_id == source_grant_id,
                ))
                if existing is not None:
                    if existing.payload_hash != digest or existing.status not in {"APPROVED", "CONSUMED"}:
                        raise ApprovalWorkflowError("Trusted approval identifier is bound to another operation.")
                    continue
                session.add(ApprovalRequestRecord(
                    id=uuid4(), execution_id=execution_id, customer_id=context.customer_id,
                    operation=request.operation, canonical_payload_json=json.dumps(payload, sort_keys=True),
                    payload_hash=digest, policy_evidence_refs_json="[]", status="APPROVED",
                    source_grant_id=source_grant_id,
                    expires_at=now + timedelta(minutes=self.expiry_minutes), decision_at=now,
                    trusted_approver_id="trusted-application", decision_reason="Pre-authorized by trusted application.",
                ))
                AuditService.append_in_session(
                    session, execution_id=execution_id, event_type="APPROVAL_GRANTED",
                    actor_category="application", metadata={"source_grant_id": str(source_grant_id),
                                                              "operation": request.operation},
                    event_key=f"preapproved-grant:{source_grant_id}",
                )

    def get_status(self, approval_id: UUID, *, customer_id: UUID) -> ApprovalView | None:
        with self.database.session() as session:
            row = session.scalar(select(ApprovalRequestRecord).where(
                ApprovalRequestRecord.id == approval_id, ApprovalRequestRecord.customer_id == customer_id,
            ))
            if row is None:
                return None
            return _view(row)

    def list_pending(self, *, customer_id: UUID) -> list[ApprovalView]:
        with self.database.session() as session:
            rows = session.scalars(select(ApprovalRequestRecord).where(
                ApprovalRequestRecord.customer_id == customer_id,
                ApprovalRequestRecord.status == "PENDING",
                ApprovalRequestRecord.expires_at > utc_now(),
            ).order_by(ApprovalRequestRecord.created_at))
            return [_view(row) for row in rows]

    def approve(self, approval_id: UUID, *, caller: TrustedApproverContext,
                reason: str = "") -> ApprovalView:
        return self._decide(approval_id, caller=caller, status="APPROVED", reason=reason)

    def reject(self, approval_id: UUID, *, caller: TrustedApproverContext,
               reason: str) -> ApprovalView:
        return self._decide(approval_id, caller=caller, status="REJECTED", reason=reason)

    def _decide(self, approval_id: UUID, *, caller: TrustedApproverContext,
                status: str, reason: str) -> ApprovalView:
        if not caller.approver_id.strip() or len(caller.approver_id) > 128:
            raise ValueError("A trusted approver identity is required.")
        if len(reason) > 1000:
            raise ValueError("Decision reason is too long.")
        with self.database.session() as session, session.begin():
            acquire_sqlite_writer(session, ApprovalRequestRecord.__table__)
            now = utc_now()
            row = session.scalar(select(ApprovalRequestRecord).where(ApprovalRequestRecord.id == approval_id))
            if row is None:
                raise LookupError("Approval request was not found.")
            execution = session.get(AgentExecution, row.execution_id)
            if execution is None or execution.customer_id != row.customer_id:
                raise ApprovalWorkflowError("Approval execution binding is invalid.")
            if caller.app_user_id is not None:
                actor = session.get(AppUser, caller.app_user_id)
                if (actor is None or not actor.is_active or actor.role not in {"APPROVER", "ADMIN"}
                        or str(actor.id) != caller.approver_id):
                    raise ApprovalAccessLost("Approval access is no longer available.")
                if actor.role == "APPROVER" and session.scalar(select(
                    user_customer_scopes.c.customer_id,
                ).where(
                    user_customer_scopes.c.user_id == actor.id,
                    user_customer_scopes.c.customer_id == row.customer_id,
                )) is None:
                    raise ApprovalAccessLost("Approval access is no longer available.")
            if row.status != "PENDING":
                raise InvalidApprovalTransition(f"Approval cannot transition from {row.status}.")
            if execution.status != "PAUSED_FOR_APPROVAL" or execution.pending_approval_id != row.id:
                raise InvalidApprovalTransition("Execution is not waiting for this approval.")
            if row.expires_at <= now:
                row.status = "EXPIRED"
                row.decision_at = now
                row.trusted_approver_id = caller.approver_id
                row.decision_reason = "Approval expired before a decision."
                _escalate_execution(execution, reason="APPROVAL_EXPIRED",
                                    message="Approval expired before a decision; request a new review.", now=now)
                AuditService.append_in_session(
                    session, execution_id=execution.id, event_type="APPROVAL_EXPIRED",
                    actor_category="system", metadata={"approval_id": str(row.id)},
                    event_key=f"approval-expired:{row.id}",
                )
                AuditService.append_in_session(
                    session, execution_id=execution.id, event_type="EXECUTION_ESCALATED",
                    actor_category="system", metadata={"reason_code": "APPROVAL_EXPIRED"},
                    event_key="execution-terminal:ESCALATED",
                )
                result = _view(row)
            else:
                row.status = status
                row.decision_at = now
                row.trusted_approver_id = caller.approver_id
                row.decision_reason = reason.strip() or None
                if status == "REJECTED":
                    _escalate_execution(execution, reason="APPROVAL_REJECTED",
                                        message="The requested operation was declined and was not executed.", now=now)
                else:
                    execution.status = "PAUSED_FOR_APPROVAL"
                    execution.updated_at = now
                AuditService.append_in_session(
                    session, execution_id=execution.id,
                    event_type=("APPROVAL_REJECTED" if status == "REJECTED" else "APPROVAL_GRANTED"),
                    actor_category="approver", metadata={"approval_id": str(row.id), "approver_id": caller.approver_id},
                    event_key=f"approval-decision:{row.id}",
                )
                if status == "REJECTED":
                    AuditService.append_in_session(
                        session, execution_id=execution.id, event_type="EXECUTION_ESCALATED",
                        actor_category="system", metadata={"reason_code": "APPROVAL_REJECTED"},
                        event_key="execution-terminal:ESCALATED",
                    )
                result = _view(row)
        return result

    def expire_pending(self) -> int:
        with self.database.session() as session, session.begin():
            acquire_sqlite_writer(session, ApprovalRequestRecord.__table__)
            now = utc_now()
            rows = list(session.scalars(select(ApprovalRequestRecord).where(
                ApprovalRequestRecord.status.in_(("PENDING", "APPROVED")), ApprovalRequestRecord.expires_at <= now,
            )))
            for row in rows:
                row.status = "EXPIRED"
                row.decision_at = now
                row.decision_reason = "Approval expired before a decision."
                execution = session.get(AgentExecution, row.execution_id)
                if execution:
                    _escalate_execution(execution, reason="APPROVAL_EXPIRED",
                                        message="Approval expired before execution; request a new review.", now=now)
                AuditService.append_in_session(
                    session, execution_id=row.execution_id, event_type="APPROVAL_EXPIRED",
                    actor_category="system", metadata={"approval_id": str(row.id)},
                    event_key=f"approval-expired:{row.id}",
                )
                if execution:
                    AuditService.append_in_session(
                        session, execution_id=row.execution_id, event_type="EXECUTION_ESCALATED",
                        actor_category="system", metadata={"reason_code": "APPROVAL_EXPIRED"},
                        event_key="execution-terminal:ESCALATED",
                    )
            return len(rows)

    def cancel(self, execution_id: UUID, *, context: TrustedCustomerContext,
               reason: str = "Cancelled by trusted application.") -> bool:
        now = utc_now()
        with self.database.session() as session, session.begin():
            acquire_sqlite_writer(session, ApprovalRequestRecord.__table__)
            execution = session.scalar(select(AgentExecution).where(
                AgentExecution.id == execution_id, AgentExecution.customer_id == context.customer_id,
            ))
            if execution is None:
                return False
            if execution.status != "PAUSED_FOR_APPROVAL":
                return False
            if execution.pending_approval_id:
                approval = session.get(ApprovalRequestRecord, execution.pending_approval_id)
                if approval and approval.status in {"PENDING", "APPROVED"}:
                    approval.status = "CANCELLED"
                    approval.decision_at = now
                    approval.decision_reason = reason[:1000]
            execution.status = ExecutionStatus.CANCELLED.value
            execution.updated_at = now
            checkpoint = json.loads(execution.checkpoint_json)
            checkpoint["status"] = ExecutionStatus.CANCELLED.value
            checkpoint["final_response"] = "This execution was cancelled before completion."
            execution.checkpoint_json = json.dumps(checkpoint, separators=(",", ":"))
            AuditService.append_in_session(
                session, execution_id=execution.id, event_type="APPROVAL_CANCELLED",
                actor_category="application", metadata={"approval_id": str(execution.pending_approval_id)} if execution.pending_approval_id else {},
                event_key=f"approval-cancelled:{execution.id}",
            )
            AuditService.append_in_session(
                session, execution_id=execution.id, event_type="EXECUTION_CANCELLED",
                actor_category="application", event_key="execution-terminal:CANCELLED",
                metadata={"status": ExecutionStatus.CANCELLED.value},
            )
            return True

    def invalidate_approved(self, approval_id: UUID, *, execution_id: UUID, reason: str) -> bool:
        now = utc_now()
        with self.database.session() as session, session.begin():
            acquire_sqlite_writer(session, ApprovalRequestRecord.__table__)
            row = session.scalar(select(ApprovalRequestRecord).where(
                ApprovalRequestRecord.id == approval_id, ApprovalRequestRecord.execution_id == execution_id,
            ))
            if row is None or row.status != "APPROVED":
                return False
            row.status = "CANCELLED"
            row.decision_at = now
            row.decision_reason = reason[:1000]
            return True

    def claim_resume(self, approval_id: UUID, *, context: TrustedCustomerContext) -> tuple[ApprovalRequestRecord, AgentExecution, str]:
        token = uuid4().hex
        expired = False
        claimed = None
        with self.database.session() as session, session.begin():
            acquire_sqlite_writer(session, AgentExecution.__table__)
            now = utc_now()
            approval = session.scalar(select(ApprovalRequestRecord).where(
                ApprovalRequestRecord.id == approval_id,
                ApprovalRequestRecord.customer_id == context.customer_id,
            ))
            if approval is None:
                raise LookupError("Approval request is unavailable.")
            execution = session.scalar(select(AgentExecution).where(
                AgentExecution.id == approval.execution_id,
                AgentExecution.customer_id == context.customer_id,
            ))
            if execution is None or approval.execution_id != execution.id:
                raise ApprovalWorkflowError("Approval execution binding is invalid.")
            if execution.pending_approval_id != approval.id:
                raise InvalidApprovalTransition("This is not the execution's pending approval.")
            try:
                stored_payload = json.loads(approval.canonical_payload_json)
                canonical_json = json.dumps(stored_payload, sort_keys=True)
            except (TypeError, json.JSONDecodeError) as exc:
                raise ApprovalWorkflowError("Stored approval payload is invalid.") from exc
            if (canonical_json != approval.canonical_payload_json
                    or stored_payload.get("operation") != approval.operation
                    or approval.payload_hash != payload_hash(execution.id, context.customer_id, stored_payload)):
                raise ApprovalWorkflowError("Stored approval payload binding is invalid.")
            if approval.status == "PENDING" and approval.expires_at <= now:
                approval.status = "EXPIRED"
                approval.decision_at = now
                approval.decision_reason = "Approval expired before resume."
                _escalate_execution(execution, reason="APPROVAL_EXPIRED",
                                    message="Approval expired before resume; request a new review.", now=now)
                AuditService.append_in_session(
                    session, execution_id=execution.id, event_type="APPROVAL_EXPIRED",
                    actor_category="system", metadata={"approval_id": str(approval.id)},
                    event_key=f"approval-expired:{approval.id}",
                )
                AuditService.append_in_session(
                    session, execution_id=execution.id, event_type="EXECUTION_ESCALATED",
                    actor_category="system", metadata={"reason_code": "APPROVAL_EXPIRED"},
                    event_key="execution-terminal:ESCALATED",
                )
                expired = True
            elif approval.status == "APPROVED" and approval.expires_at <= now:
                approval.status = "EXPIRED"
                approval.decision_at = now
                approval.decision_reason = "Approval expired before resume."
                _escalate_execution(execution, reason="APPROVAL_EXPIRED",
                                    message="Approval expired before resume; request a new review.", now=now)
                AuditService.append_in_session(
                    session, execution_id=execution.id, event_type="APPROVAL_EXPIRED",
                    actor_category="system", metadata={"approval_id": str(approval.id)},
                    event_key=f"approval-expired:{approval.id}",
                )
                AuditService.append_in_session(
                    session, execution_id=execution.id, event_type="EXECUTION_ESCALATED",
                    actor_category="system", metadata={"reason_code": "APPROVAL_EXPIRED"},
                    event_key="execution-terminal:ESCALATED",
                )
                expired = True
            if expired:
                pass
            else:
                if execution.resume_lease_expires_at and execution.resume_lease_expires_at > now:
                    raise ConcurrentResume("Another worker currently owns the resume lease.")
                if approval.status not in {"APPROVED", "CONSUMED"}:
                    raise InvalidApprovalTransition(f"Approval in {approval.status} cannot resume.")
                if approval.status == "APPROVED" and execution.status != "PAUSED_FOR_APPROVAL":
                    raise InvalidApprovalTransition("Execution is not waiting for this approval.")
                if approval.status == "CONSUMED" and execution.status != "RUNNING":
                    raise InvalidApprovalTransition("Consumed approval can only reconcile a running execution.")
                execution.status = "RUNNING"
                execution.resume_lease_token = token
                execution.resume_lease_expires_at = now + timedelta(seconds=self.resume_lease_seconds)
                execution.updated_at = now
                execution.state_version += 1
                claimed = approval, execution, token
        if expired:
            raise ApprovalExpired("Approval expired before resume.")
        assert claimed is not None
        return claimed

    def claim_interrupted(self, execution_id: UUID, *, context: TrustedCustomerContext) -> tuple[AgentExecution, str]:
        now = utc_now()
        token = uuid4().hex
        with self.database.session() as session, session.begin():
            acquire_sqlite_writer(session, AgentExecution.__table__)
            execution = session.scalar(select(AgentExecution).where(
                AgentExecution.id == execution_id, AgentExecution.customer_id == context.customer_id,
            ))
            if execution is None or execution.status != ExecutionStatus.RUNNING.value:
                raise LookupError("Interrupted execution is unavailable.")
            if execution.resume_lease_expires_at and execution.resume_lease_expires_at > now:
                raise ConcurrentResume("Another worker currently owns this execution.")
            execution.resume_lease_token = token
            execution.resume_lease_expires_at = now + timedelta(seconds=self.resume_lease_seconds)
            execution.updated_at = now
            AuditService.append_in_session(
                session, execution_id=execution.id, event_type="RECOVERY_ATTEMPTED",
                actor_category="application", metadata={"mode": "interrupted"},
                event_key=f"recovery-claim:{token}",
            )
            session.flush()
            return execution, token

    def complete_resume(self, execution_id: UUID, *, lease_token: str, state, status: ExecutionStatus,
                        remaining_seconds: float) -> None:
        from backend.app.agent.persistence import checkpoint_payload
        now = utc_now()
        with self.database.session() as session, session.begin():
            row = session.scalar(select(AgentExecution).where(
                AgentExecution.id == execution_id, AgentExecution.resume_lease_token == lease_token,
            ))
            if row is None:
                raise ConcurrentResume("Resume lease is no longer owned by this worker.")
            row.checkpoint_json = json.dumps(checkpoint_payload(state), separators=(",", ":"))
            row.status = status.value
            row.current_step = "terminal"
            row.iterations, row.tool_calls = state["iterations"], state["tool_calls"]
            row.retry_count = state["retry_count"]
            row.remaining_seconds = max(0.0, remaining_seconds)
            row.resume_lease_token = None
            row.resume_lease_expires_at = None
            row.pending_approval_id = None
            row.state_version += 1
            row.updated_at = now
            event_type = {
                ExecutionStatus.COMPLETED: "EXECUTION_COMPLETED",
                ExecutionStatus.ESCALATED: "EXECUTION_ESCALATED",
                ExecutionStatus.CANCELLED: "EXECUTION_CANCELLED",
                ExecutionStatus.FAILED: "EXECUTION_FAILED",
            }.get(status)
            if event_type:
                AuditService.append_in_session(
                    session, execution_id=execution_id, event_type=event_type, actor_category="system",
                    metadata={"status": status.value}, event_key=f"execution-terminal:{status.value}",
                )

    def release_resume(self, execution_id: UUID, *, lease_token: str) -> None:
        """Make a failed worker's checkpoint claimable after its transaction unwinds."""
        with self.database.session() as session, session.begin():
            row = session.scalar(select(AgentExecution).where(
                AgentExecution.id == execution_id, AgentExecution.resume_lease_token == lease_token,
            ))
            if row is not None:
                approval = session.get(ApprovalRequestRecord, row.pending_approval_id) if row.pending_approval_id else None
                row.resume_lease_token = None
                row.resume_lease_expires_at = None
                row.status = "RUNNING" if approval and approval.status == "CONSUMED" else (
                    "PAUSED_FOR_APPROVAL" if row.pending_approval_id else "RUNNING"
                )
                row.updated_at = utc_now()

    def mark_consumed(self, session: Session, approval_id: UUID, *, execution_id: UUID,
                      customer_id: UUID, operation: str, payload: dict, payload_digest: str,
                      operation_id: UUID) -> None:
        row = session.scalar(select(ApprovalRequestRecord).where(ApprovalRequestRecord.id == approval_id))
        if row is None:
            row = session.scalar(select(ApprovalRequestRecord).where(
                ApprovalRequestRecord.source_grant_id == approval_id,
                ApprovalRequestRecord.execution_id == execution_id,
                ApprovalRequestRecord.customer_id == customer_id,
            ))
        # The optional return keeps compatibility for trusted grants created by older callers
        # that predate persistent grant registration.
        if row is None:
            return
        if (row is None or row.execution_id != execution_id or row.customer_id != customer_id
                or row.operation != operation or row.payload_hash != payload_digest
                or row.canonical_payload_json != json.dumps(payload, sort_keys=True)):
            raise ApprovalWorkflowError("Persisted approval does not match the requested operation.")
        if row.expires_at <= utc_now():
            raise ApprovalExpired("Approval expired before operation execution.")
        if row.status == "CONSUMED":
            if row.consumption_reference != operation_id:
                raise InvalidApprovalTransition("Approval was consumed by a different operation.")
            return
        if row.status != "APPROVED":
            raise InvalidApprovalTransition(f"Approval in {row.status} cannot be consumed.")
        row.status = "CONSUMED"
        row.consumed_at = utc_now()
        row.consumption_reference = operation_id
