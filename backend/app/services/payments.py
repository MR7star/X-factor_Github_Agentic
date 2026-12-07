from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from backend.app.db.types import from_minor_units, to_minor_units
from backend.app.models import Payment, PaymentStatus, Refund, RefundStatus
from backend.app.schemas.common import ErrorCode
from backend.app.schemas.enterprise import (
    OrderLookup,
    OrderPayments,
    PaymentDetails,
    PaymentLookup,
    RefundableAmount,
    RefundDetails,
    RefundInput,
)
from backend.app.services.errors import BusinessError, idempotency_conflict
from backend.app.services.orders import find_order
from backend.app.services.transactions import acquire_sqlite_writer


REFUNDABLE_STATUSES = frozenset({PaymentStatus.CAPTURED, PaymentStatus.PARTIALLY_REFUNDED})
CAPTURED_STATUSES = REFUNDABLE_STATUSES | {PaymentStatus.REFUNDED}
RESERVED_REFUND_STATUSES = frozenset({RefundStatus.PENDING, RefundStatus.APPROVED})


def _find_payment(session: Session, lookup: PaymentLookup) -> Payment:
    identifier = (
        Payment.id == lookup.payment_id if lookup.payment_id
        else Payment.payment_reference == lookup.payment_reference
    )
    payment = session.scalar(select(Payment).where(identifier).options(joinedload(Payment.order)))
    if payment is None:
        raise BusinessError(ErrorCode.PAYMENT_NOT_FOUND, "Payment was not found.")
    if payment.order is None:
        raise BusinessError(ErrorCode.ORDER_NOT_FOUND, "The payment's associated order was not found.")
    return payment


def _payment_details(payment: Payment) -> PaymentDetails:
    return PaymentDetails(
        payment_id=payment.id,
        payment_reference=payment.payment_reference,
        order_id=payment.order_id,
        order_number=payment.order.order_number,
        amount=payment.amount,
        status=payment.status,
        created_at=payment.created_at,
    )


def get_payment_details(session: Session, lookup: PaymentLookup) -> PaymentDetails:
    return _payment_details(_find_payment(session, lookup))


def get_order_payments(session: Session, lookup: OrderLookup) -> OrderPayments:
    order = find_order(session, lookup)
    payments = session.scalars(
        select(Payment).where(Payment.order_id == order.id).order_by(Payment.created_at, Payment.id)
    )
    return OrderPayments(
        order_id=order.id,
        order_number=order.order_number,
        payments=[_payment_details(payment) for payment in payments],
    )


def _refund_totals(session: Session, payment: Payment) -> tuple[int, int]:
    refunds = session.execute(
        select(Refund.status, Refund.amount).where(
            Refund.payment_id == payment.id,
            Refund.status.in_(RESERVED_REFUND_STATUSES | {RefundStatus.PROCESSED}),
        )
    )
    processed = 0
    reserved = 0
    for status, amount in refunds:
        if status == RefundStatus.PROCESSED:
            processed += to_minor_units(amount)
        else:
            reserved += to_minor_units(amount)
    return processed, reserved


def get_refundable_amount(session: Session, lookup: PaymentLookup) -> RefundableAmount:
    payment = _find_payment(session, lookup)
    processed, reserved = _refund_totals(session, payment)
    captured = to_minor_units(payment.amount) if payment.status in CAPTURED_STATUSES else 0
    refundable = (
        max(0, captured - processed - reserved) if payment.status in REFUNDABLE_STATUSES else 0
    )
    return RefundableAmount(
        payment_id=payment.id,
        payment_reference=payment.payment_reference,
        status=payment.status,
        captured_amount=from_minor_units(captured),
        processed_refunds=from_minor_units(processed),
        reserved_refunds=from_minor_units(reserved),
        refundable_amount=from_minor_units(refundable),
    )


def _refund_details(refund: Refund, *, replayed: bool = False) -> RefundDetails:
    return RefundDetails(
        operation_id=refund.id,
        replayed=replayed,
        refund_reference=refund.refund_reference,
        payment_id=refund.payment_id,
        order_id=refund.payment.order_id,
        amount=refund.amount,
        status=refund.status,
        created_at=refund.created_at,
    )


def process_refund(session: Session, request: RefundInput) -> RefundDetails:
    acquire_sqlite_writer(session, Payment.__table__)
    existing = session.scalar(select(Refund).where(Refund.idempotency_key == request.idempotency_key))
    if existing is not None:
        same_payment = (
            existing.payment_id == request.payment_id if request.payment_id
            else existing.payment.payment_reference == request.payment_reference
        )
        if not same_payment or existing.amount != request.amount or existing.reason != request.reason:
            raise idempotency_conflict()
        return _refund_details(existing, replayed=True)

    payment = _find_payment(session, request)
    if payment.status not in REFUNDABLE_STATUSES:
        raise BusinessError(ErrorCode.PAYMENT_NOT_REFUNDABLE, "The payment status does not allow a refund.")

    paid = to_minor_units(payment.amount)
    requested = to_minor_units(request.amount)
    processed, reserved = _refund_totals(session, payment)
    if requested > paid - processed - reserved:
        raise BusinessError(ErrorCode.REFUND_EXCEEDS_BALANCE, "The amount exceeds the remaining refundable balance.")

    refund = Refund(
        payment=payment,
        amount=from_minor_units(requested),
        status=RefundStatus.PROCESSED,
        refund_reference=f"SIM-REF-{uuid4().hex}",
        idempotency_key=request.idempotency_key,
        reason=request.reason,
    )
    payment.status = (
        PaymentStatus.REFUNDED if processed + requested == paid else PaymentStatus.PARTIALLY_REFUNDED
    )
    session.add(refund)
    session.flush()
    return _refund_details(refund)
