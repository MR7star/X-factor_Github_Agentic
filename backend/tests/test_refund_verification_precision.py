"""Independent refund verification uses exact cents at every ledger boundary."""

import json
from datetime import timedelta
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

from alembic import command
from alembic.config import Config
import pytest
from sqlalchemy import func, select

from backend.app.agent.approvals import payload_hash
from backend.app.db.base import utc_now
from backend.app.db.session import Database
from backend.app.db.types import to_minor_units
from backend.app.models import AgentExecution, ApprovalRequestRecord, Payment, PaymentStatus, Refund, RefundStatus
from backend.app.verification.contracts import VerificationRequest, VerificationStatus, VerificationType
from backend.app.verification.refunds import verify_refund
from backend.seed_demo import DEMO_CUSTOMER_IDS, seed_demo


@pytest.fixture()
def database(tmp_path: Path):
    url = f"sqlite:///{(tmp_path / 'refund-precision.db').as_posix()}"
    config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    config.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
    command.upgrade(config, "head")
    database = Database(url)
    try:
        with database.session() as session:
            seed_demo(session)
        yield database
    finally:
        database.dispose()


def verify_case(database: Database, *, payment_amount: str, refunds: list[tuple[str, RefundStatus]],
                payment_status: PaymentStatus, expected_status: VerificationStatus):
    execution_id, approval_id, operation_id = uuid4(), uuid4(), uuid4()
    customer_id = DEMO_CUSTOMER_IDS[1]
    key = f"precision-{operation_id}"
    now = utc_now()
    with database.session() as session, session.begin():
        payment = session.scalar(select(Payment).where(Payment.payment_reference == "DEMO-PAY-REFUND"))
        payment.amount = Decimal(payment_amount)
        payment.status = payment_status
        target_amount = Decimal(refunds[0][0])
        payload = {"operation": "process_refund", "resource_id": str(payment.id),
                   "amount": format(target_amount, ".2f")}
        session.add(AgentExecution(id=execution_id, customer_id=customer_id,
                                   status="COMPLETED", original_request="Fixture refund",
                                   checkpoint_json="{}"))
        session.add(ApprovalRequestRecord(
            id=approval_id, execution_id=execution_id, customer_id=customer_id,
            operation="process_refund", canonical_payload_json=json.dumps(payload, sort_keys=True),
            payload_hash=payload_hash(execution_id, customer_id, payload), status="CONSUMED",
            policy_evidence_refs_json="[]", expires_at=now + timedelta(minutes=1),
            consumed_at=now, consumption_reference=operation_id,
        ))
        for index, (amount, status) in enumerate(refunds):
            session.add(Refund(
                id=operation_id if index == 0 else uuid4(), payment_id=payment.id,
                amount=Decimal(amount), status=status, reason="Fictional test",
                refund_reference=f"TEST-REF-{uuid4()}",
                idempotency_key=key if index == 0 else f"precision-{uuid4()}",
            ))
        payment_id = payment.id
    request = VerificationRequest(
        execution_id=execution_id, customer_id=customer_id, verification_type=VerificationType.REFUND,
        operation_id=operation_id, operation="process_refund", resource_id=payment_id,
        expected_amount=target_amount, idempotency_key=key, approval_id=approval_id,
    )
    with database.session() as session:
        result = verify_refund(session, request)
    assert result.status == expected_status
    totals = result.evidence[1]
    assert totals["processed_refunds_minor_units"] == sum(
        to_minor_units(Decimal(amount)) for amount, status in refunds if status == RefundStatus.PROCESSED
    )
    assert totals["applicable_refunds_minor_units"] == sum(
        to_minor_units(Decimal(amount)) for amount, status in refunds
        if status in (RefundStatus.PROCESSED, RefundStatus.PENDING, RefundStatus.APPROVED)
    )
    assert totals["payment_amount_minor_units"] == to_minor_units(Decimal(payment_amount))
    return result


def test_sql_sum_reproduces_second_money_conversion(database: Database) -> None:
    with database.session() as session, session.begin():
        payment = session.scalar(select(Payment).where(Payment.payment_reference == "DEMO-PAY-REFUND"))
        session.add(Refund(payment_id=payment.id, amount=Decimal("39.90"),
                           status=RefundStatus.PROCESSED, reason="Fixture",
                           refund_reference=f"TEST-REF-{uuid4()}"))
    with database.session() as session:
        raw_sum = session.scalar(select(func.sum(Refund.amount)).where(Refund.payment_id == payment.id))
        assert raw_sum == Decimal("39.90")
        assert int(raw_sum) == 39  # The old verifier mislabeled this as 39 cents.


@pytest.mark.parametrize(("payment_amount", "refunds", "payment_status", "expected_status"), [
    ("39.90", [("39.90", RefundStatus.PROCESSED)], PaymentStatus.REFUNDED, VerificationStatus.VERIFIED),
    ("39.90", [("10.10", RefundStatus.PROCESSED), ("5.05", RefundStatus.PENDING)],
     PaymentStatus.PARTIALLY_REFUNDED, VerificationStatus.VERIFIED),
    ("39.90", [("10.10", RefundStatus.PROCESSED), ("20.20", RefundStatus.PROCESSED),
               ("9.60", RefundStatus.PROCESSED)], PaymentStatus.REFUNDED, VerificationStatus.VERIFIED),
    ("39.90", [("39.90", RefundStatus.PROCESSED), ("0.01", RefundStatus.PROCESSED)],
     PaymentStatus.REFUNDED, VerificationStatus.FAILED),
    ("39.90", [("39.90", RefundStatus.PROCESSED), ("0.01", RefundStatus.APPROVED)],
     PaymentStatus.REFUNDED, VerificationStatus.FAILED),
    ("39.90", [("0.01", RefundStatus.PROCESSED)], PaymentStatus.REFUNDED, VerificationStatus.FAILED),
    ("39.90", [("0.01", RefundStatus.PROCESSED)], PaymentStatus.CAPTURED, VerificationStatus.FAILED),
    ("92233720368547758.07", [("92233720368547758.07", RefundStatus.PROCESSED)],
     PaymentStatus.REFUNDED, VerificationStatus.VERIFIED),
    ("92233720368547758.07", [("92233720368547758.07", RefundStatus.PROCESSED),
                               ("0.01", RefundStatus.PROCESSED)],
     PaymentStatus.REFUNDED, VerificationStatus.FAILED),
])
def test_refund_verification_exact_limits(database: Database, payment_amount, refunds,
                                          payment_status, expected_status) -> None:
    verify_case(database, payment_amount=payment_amount, refunds=refunds,
                payment_status=payment_status, expected_status=expected_status)
