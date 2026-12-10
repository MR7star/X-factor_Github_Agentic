"""Independent refund ledger and approval verification."""

from sqlalchemy import func, select
from sqlalchemy.orm import joinedload

from backend.app.db.types import to_minor_units
from backend.app.models import Order, Payment, Refund, RefundStatus
from backend.app.verification.common import approval_is_consumed, outcome
from backend.app.verification.contracts import VerificationOutcome, VerificationRequest, VerificationStatus


def verify_refund(session, request: VerificationRequest) -> VerificationOutcome:
    if not all((request.operation_id, request.resource_id, request.idempotency_key, request.expected_amount)):
        return outcome(request, VerificationStatus.FAILED, "INCOMPLETE_OPERATION_EVIDENCE", [])
    rows = list(session.scalars(select(Refund).join(Payment).join(Order).where(
        Refund.id == request.operation_id, Refund.payment_id == request.resource_id,
        Refund.idempotency_key == request.idempotency_key, Order.customer_id == request.customer_id,
    ).options(joinedload(Refund.payment).joinedload(Payment.order))))
    if len(rows) != 1:
        reason = "MISSING_OPERATION_RECORD" if not rows else "DUPLICATE_OPERATION_RECORD"
        return outcome(request, VerificationStatus.FAILED, reason, [{"matching_rows": len(rows)}])
    refund = rows[0]
    evidence = [{"refund_id": str(refund.id), "payment_id": str(refund.payment_id),
                 "amount_minor_units": to_minor_units(refund.amount), "status": refund.status.value,
                 "idempotency_key": refund.idempotency_key}]
    processed = session.scalar(select(func.coalesce(func.sum(Refund.amount), 0)).where(
        Refund.payment_id == refund.payment_id, Refund.status == RefundStatus.PROCESSED,
    )) or 0
    applicable = session.scalar(select(func.coalesce(func.sum(Refund.amount), 0)).where(
        Refund.payment_id == refund.payment_id,
        Refund.status.in_((RefundStatus.PROCESSED, RefundStatus.PENDING, RefundStatus.APPROVED)),
    )) or 0
    evidence.append({"processed_refunds_minor_units": int(processed),
                     "applicable_refunds_minor_units": int(applicable),
                     "payment_amount_minor_units": to_minor_units(refund.payment.amount)})
    if (refund.status != RefundStatus.PROCESSED or refund.amount != request.expected_amount
            or applicable > to_minor_units(refund.payment.amount)):
        return outcome(request, VerificationStatus.FAILED, "REFUND_AMOUNT_OR_STATUS_MISMATCH", evidence)
    if not approval_is_consumed(session, request):
        return outcome(request, VerificationStatus.FAILED, "APPROVAL_NOT_CONSUMED_FOR_OPERATION", evidence)
    return outcome(request, VerificationStatus.VERIFIED, None, evidence)
