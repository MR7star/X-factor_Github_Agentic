"""Shared contracts and approval binding checks for business verifiers."""

import json
from decimal import Decimal

from sqlalchemy import select

from backend.app.agent.approvals import payload_hash
from backend.app.models import ApprovalRequestRecord
from backend.app.verification.contracts import VerificationOutcome, VerificationRequest, VerificationStatus


def outcome(request: VerificationRequest, status: VerificationStatus, reason: str | None, evidence: list[dict]):
    return VerificationOutcome(
        verification_type=request.verification_type, operation_id=request.operation_id,
        status=status, reason_code=reason, evidence=evidence,
        policy_references=request.policy_references,
        approval_references=([{"approval_id": str(request.approval_id)}] if request.approval_id else []),
    )


def approval_is_consumed(session, request: VerificationRequest) -> bool:
    if request.approval_id is None or request.operation_id is None or request.operation is None:
        return False
    row = session.scalar(select(ApprovalRequestRecord).where(
        ApprovalRequestRecord.execution_id == request.execution_id,
        ApprovalRequestRecord.customer_id == request.customer_id,
        (ApprovalRequestRecord.id == request.approval_id)
        | (ApprovalRequestRecord.source_grant_id == request.approval_id),
    ))
    if row is None or row.status != "CONSUMED" or row.consumption_reference != request.operation_id:
        return False
    try:
        payload = json.loads(row.canonical_payload_json)
    except (TypeError, json.JSONDecodeError):
        return False
    if (payload.get("operation") != request.operation
            or row.payload_hash != payload_hash(request.execution_id, request.customer_id, payload)
            or row.consumed_at is None or row.consumed_at > row.expires_at
            or payload.get("resource_id") != str(request.resource_id)):
        return False
    if request.expected_amount is not None and Decimal(payload.get("amount", "-1")) != request.expected_amount:
        return False
    if request.expected_quantity is not None and payload.get("quantity") != request.expected_quantity:
        return False
    return True
