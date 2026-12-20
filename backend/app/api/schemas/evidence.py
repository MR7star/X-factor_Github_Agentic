"""Explicit public projections for execution audit and verification reads."""

import re
from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict

from backend.app.audit.contracts import AuditEventView, ExecutionAuditHistory, ExecutionSummary, VerificationView
from backend.app.db.types import SQLITE_INTEGER_MAX, from_minor_units


class _PublicModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PolicyReferencePublic(_PublicModel):
    policy_identifier: str
    version: str | None = None
    section_identifier: str | None = None
    chunk_identifier: str | None = None


class ApprovalReferencePublic(_PublicModel):
    approval_id: UUID


class VerificationEvidencePublic(_PublicModel):
    refund_id: UUID | None = None
    payment_id: UUID | None = None
    replacement_id: UUID | None = None
    order_item_id: UUID | None = None
    historical_evidence_id: str | None = None
    source: str | None = None
    status: str | None = None
    quantity: int | None = None
    allocated_quantity: int | None = None
    total_replaced_for_item: int | None = None
    matching_rows: int | None = None
    refund_amount: str | None = None
    processed_refunds_amount: str | None = None
    applicable_refunds_amount: str | None = None
    payment_amount: str | None = None


class VerificationResultPublic(_PublicModel):
    verification_id: UUID
    execution_id: UUID
    operation_id: UUID | None
    verification_type: str
    status: str
    evidence: list[VerificationEvidencePublic]
    reason_code: str | None
    policy_references: list[PolicyReferencePublic]
    approval_references: list[ApprovalReferencePublic]
    attempt_number: int
    verified_at: datetime


class VerificationHistoryPublic(_PublicModel):
    execution_id: UUID
    results: list[VerificationResultPublic]


class AuditMetadataPublic(_PublicModel):
    tool: str | None = None
    evidence_id: str | None = None
    operation: str | None = None
    status: str | None = None
    success: bool | None = None
    error_code: str | None = None
    attempt: int | None = None
    mode: str | None = None
    approval_id: UUID | None = None
    verification_id: UUID | None = None
    reason_code: str | None = None
    policy_references: list[PolicyReferencePublic] | None = None


class AuditEventPublic(_PublicModel):
    event_id: UUID
    execution_id: UUID
    sequence_number: int
    event_type: str
    actor_category: str
    metadata: AuditMetadataPublic
    correlation_id: UUID | None
    operation_id: UUID | None
    occurred_at: datetime


class AuditApprovalPublic(_PublicModel):
    approval_id: UUID
    operation: str
    status: str
    created_at: datetime
    expires_at: datetime
    decision_at: datetime | None
    policy_evidence_references: list[PolicyReferencePublic]


class ExecutionAuditPublic(_PublicModel):
    summary: ExecutionSummary
    timeline: list[AuditEventPublic]
    tool_invocations: list[AuditEventPublic]
    policy_evidence_references: list[PolicyReferencePublic]
    approvals: list[AuditApprovalPublic]
    recovery_attempts: list[AuditEventPublic]
    verification_results: list[VerificationResultPublic]
    final_status: str


_CODE = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,79}$")
_EVIDENCE_ID = re.compile(r"^e[0-9]{1,5}$")


def _code(value: object) -> str | None:
    return value if isinstance(value, str) and _CODE.fullmatch(value) else None


def _uuid(value: object) -> UUID | None:
    try:
        return UUID(str(value))
    except (TypeError, ValueError, AttributeError):
        return None


def _count(value: object) -> int | None:
    return value if type(value) is int and 0 <= value <= SQLITE_INTEGER_MAX else None


def _money(value: object) -> str | None:
    if type(value) is not int or not -2**63 <= value <= SQLITE_INTEGER_MAX:
        return None
    return format(from_minor_units(value), ".2f")


def _policy_references(value: object) -> list[PolicyReferencePublic]:
    if not isinstance(value, list):
        return []
    result = []
    for row in value:
        if not isinstance(row, dict):
            continue
        policy_id = row.get("policy_identifier")
        if not isinstance(policy_id, str) or not policy_id or len(policy_id) > 96:
            continue
        result.append(PolicyReferencePublic(
            policy_identifier=policy_id,
            version=row.get("version")[:32] if isinstance(row.get("version"), str) else None,
            section_identifier=(row.get("section_identifier")[:128]
                                if isinstance(row.get("section_identifier"), str) else None),
            chunk_identifier=(row.get("chunk_identifier")[:64]
                              if isinstance(row.get("chunk_identifier"), str) else None),
        ))
    return result


def project_verification(row: VerificationView) -> VerificationResultPublic:
    evidence = []
    for item in row.evidence:
        if not isinstance(item, dict):
            continue
        historical = item.get("historical_evidence_id")
        evidence.append(VerificationEvidencePublic(
            refund_id=_uuid(item.get("refund_id")), payment_id=_uuid(item.get("payment_id")),
            replacement_id=_uuid(item.get("replacement_id")), order_item_id=_uuid(item.get("order_item_id")),
            historical_evidence_id=(historical if isinstance(historical, str)
                                    and _EVIDENCE_ID.fullmatch(historical) else None),
            source="authoritative_database" if item.get("source") == "authoritative_database" else None,
            status=_code(item.get("status")), quantity=_count(item.get("quantity")),
            allocated_quantity=_count(item.get("allocated_quantity")),
            total_replaced_for_item=_count(item.get("total_replaced_for_item")),
            matching_rows=_count(item.get("matching_rows")),
            refund_amount=_money(item.get("amount_minor_units")),
            processed_refunds_amount=_money(item.get("processed_refunds_minor_units")),
            applicable_refunds_amount=_money(item.get("applicable_refunds_minor_units")),
            payment_amount=_money(item.get("payment_amount_minor_units")),
        ))
    approvals = []
    for item in row.approval_references:
        approval_id = _uuid(item.get("approval_id")) if isinstance(item, dict) else None
        if approval_id is not None:
            approvals.append(ApprovalReferencePublic(approval_id=approval_id))
    return VerificationResultPublic(
        verification_id=row.verification_id, execution_id=row.execution_id,
        operation_id=row.operation_id, verification_type=row.verification_type, status=row.status,
        evidence=evidence, reason_code=_code(row.reason_code),
        policy_references=_policy_references(row.policy_references), approval_references=approvals,
        attempt_number=row.attempt_number, verified_at=row.verified_at,
    )


def _event(row: AuditEventView) -> AuditEventPublic:
    source = row.metadata if isinstance(row.metadata, dict) else {}
    evidence_id = source.get("evidence_id")
    return AuditEventPublic(
        event_id=row.event_id, execution_id=row.execution_id, sequence_number=row.sequence_number,
        event_type=row.event_type, actor_category=row.actor_category,
        metadata=AuditMetadataPublic(
            tool=_code(source.get("tool")),
            evidence_id=(evidence_id if isinstance(evidence_id, str)
                         and _EVIDENCE_ID.fullmatch(evidence_id) else None),
            operation=_code(source.get("operation")), status=_code(source.get("status")),
            success=source.get("success") if type(source.get("success")) is bool else None,
            error_code=_code(source.get("error_code")), attempt=_count(source.get("attempt")),
            mode=_code(source.get("mode")), approval_id=_uuid(source.get("approval_id")),
            verification_id=_uuid(source.get("verification_id")),
            reason_code=_code(source.get("reason_code")),
            policy_references=(_policy_references(source.get("policy_references"))
                               if "policy_references" in source else None),
        ),
        correlation_id=row.correlation_id, operation_id=row.operation_id, occurred_at=row.occurred_at,
    )


def project_audit(history: ExecutionAuditHistory) -> ExecutionAuditPublic:
    timeline = [_event(row) for row in history.timeline]
    by_id = {event.event_id: event for event in timeline}
    approvals = []
    for item in history.approvals:
        if not isinstance(item, dict):
            continue
        approval_id = _uuid(item.get("approval_id"))
        if approval_id is None:
            continue
        approvals.append(AuditApprovalPublic(
            approval_id=approval_id, operation=item["operation"], status=item["status"],
            created_at=item["created_at"], expires_at=item["expires_at"],
            decision_at=item.get("decision_at"),
            policy_evidence_references=_policy_references(item.get("policy_evidence_references")),
        ))
    return ExecutionAuditPublic(
        summary=history.summary, timeline=timeline,
        tool_invocations=[by_id[row.event_id] for row in history.tool_invocations],
        policy_evidence_references=_policy_references(history.policy_evidence_references),
        approvals=approvals,
        recovery_attempts=[by_id[row.event_id] for row in history.recovery_attempts],
        verification_results=[project_verification(row) for row in history.verification_results],
        final_status=history.final_status,
    )
