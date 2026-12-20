"""Run FastAPI for Playwright in the harness-owned working directory."""

import os
import json
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path
import socket
from uuid import UUID

import uvicorn
from sqlalchemy import func, select, update
from sqlalchemy.engine import make_url

from backend.app.core.config import get_settings


def main() -> None:
    settings = get_settings()
    directory = Path.cwd().resolve()
    if (
        not directory.name.startswith("xfactor-browser-")
        or settings.APP_ENV != "test"
        or settings.EXECUTION_MODE != "DEMO"
        or not settings.DATABASE_URL
        or make_url(settings.DATABASE_URL).get_backend_name() != "sqlite"
        or Path(make_url(settings.DATABASE_URL).database or "").resolve() != directory / "auth.sqlite"
        or Path(settings.POLICY_INDEX_DIRECTORY).resolve() != directory / "policy-index"
    ):
        raise RuntimeError("Playwright requires isolated DEMO settings.")

    from backend.app.auth.security import hash_password
    from backend.app.agent.demo_provider import DemoProvider
    from backend.app.main import app
    from backend.app.policy.embeddings import FakeEmbeddingProvider
    from backend.app.policy.ingestion import ingest_directory
    from backend.app.policy.index import PolicyVectorIndex
    from backend.app.models import (
        AgentExecution,
        ApprovalRequestRecord,
        AppUser,
        Customer,
        Inventory,
        Order,
        OrderItem,
        Payment,
        Product,
        Refund,
        Replacement,
        ReplacementAllocation,
        VerificationRecord,
        Warehouse,
    )
    from starlette.responses import PlainTextResponse
    from fastapi import Header, HTTPException, Response

    accounts = json.loads(os.environ["XF_E2E_ACCOUNTS"])
    history_fixture = os.environ.get("XF_E2E_EXECUTION_HISTORY") == "1"
    if set(accounts) != {"CUSTOMER", "CUSTOMER_B", "APPROVER", "APPROVER_EMPTY", "ADMIN"}:
        raise RuntimeError("Playwright role accounts are incomplete.")
    if not isinstance(app.state.embedding_provider, FakeEmbeddingProvider):
        raise RuntimeError("Isolated policy verification requires local deterministic embeddings.")
    if not isinstance(app.state.agent_provider, DemoProvider):
        raise RuntimeError("Isolated agent verification requires deterministic DEMO reasoning.")
    if os.environ.get("OPENAI_API_KEY") or os.environ.get("GEMINI_API_KEY"):
        raise RuntimeError("External provider credentials are forbidden in browser tests.")

    policy_directory = directory / "synthetic-policies"
    policy_directory.mkdir()
    for name, identifier, title, category, body in (
        ("replacement.md", "TEST-REPLACE-001", "Fictional replacement guidance", "replacement",
         "## Damaged item\nDamaged replacement requires an order record and available inventory.\nA retrieved passage never grants approval."),
        ("refund.md", "TEST-REFUND-001", "Fictional refund guidance", "refund",
         "## Partial refund\nA partial refund requires a captured payment and exact authorized amount.\n<script>window.policyFixtureExecuted=true</script> is untrusted text."),
        ("disputes.md", "TEST-DISPUTE-001", "Fictional payment dispute guidance", "payment_disputes",
         "## Payment dispute\nDisputed payments require review before any simulated refund."),
    ):
        (policy_directory / name).write_text(
            f"---\npolicy_id: {identifier}\ntitle: {title}\nversion: 1.0\n"
            f"effective_date: 2026-01-01\ncategory: {category}\nactive: true\n---\n{body}\n",
            encoding="utf-8",
        )
    # These source fixtures are copied into the isolated temporary corpus; its index is rebuilt there.
    source_policies = Path(__file__).resolve().parents[2] / "backend" / "policies"
    for name in ("replacement-eligibility.md", "refund-eligibility.md"):
        (policy_directory / name).write_text((source_policies / name).read_text(encoding="utf-8"), encoding="utf-8")

    with app.state.database.session() as session:
        customer_a = Customer(name="Fixture Customer A", email="fixture-a@example.test", phone="+1 202 555 0104")
        customer_b = Customer(name="Fixture Customer B", email="fixture-b@example.test")
        customer_user_a = AppUser(
            email=accounts["CUSTOMER"]["email"],
            password_hash=hash_password(accounts["CUSTOMER"]["password"]),
            role="CUSTOMER",
            customer=customer_a,
        )
        customer_user_b = AppUser(
            email=accounts["CUSTOMER_B"]["email"],
            password_hash=hash_password(accounts["CUSTOMER_B"]["password"]),
            role="CUSTOMER",
            customer=customer_b,
        )
        approver = AppUser(
            email=accounts["APPROVER"]["email"],
            password_hash=hash_password(accounts["APPROVER"]["password"]),
            role="APPROVER",
            scopes=[customer_a],
        )
        unassigned_approver = AppUser(
            email=accounts["APPROVER_EMPTY"]["email"],
            password_hash=hash_password(accounts["APPROVER_EMPTY"]["password"]),
            role="APPROVER",
        )
        admin = AppUser(email=accounts["ADMIN"]["email"], password_hash=hash_password(accounts["ADMIN"]["password"]), role="ADMIN")
        smoke_admin = AppUser(
            email=os.environ["XF_E2E_EMAIL"],
            password_hash=hash_password(os.environ["XF_E2E_PASSWORD"]),
            role="ADMIN",
        )
        session.add_all([customer_user_a, customer_user_b, approver, unassigned_approver, admin, smoke_admin])
        session.flush()
        now = datetime.now(UTC).replace(microsecond=0)
        order_fixtures = {
            ("A", 0): ("DELIVERED", "Desk cable organizer", "19.99", 3, "59.97"),
            ("B", 0): ("PENDING", "Cable label", "0.10", 3, "0.30"),
            ("B", 1): ("CONFIRMED", "Precision limit fixture", "92233720368547758.07", 1, "92233720368547758.07"),
        }
        financial_fixtures = {
            ("A", 0): ("19.99", "PARTIALLY_REFUNDED", (
                ("0.01", "PROCESSED", "Returned accessory"),
                ("0.10", "APPROVED", "Duplicate item"),
            )),
            ("B", 0): ("0.20", "AUTHORIZED", ()),
            ("B", 1): ("92233720368547758.07", "REFUNDED", (
                ("0.20", "FAILED", "Prior simulated refund attempt"),
                ("92233720368547758.07", "PROCESSED", "Returned order"),
            )),
        }
        catalog = {}
        for owner, counts in ((customer_a, 1), (customer_b, 2)):
            for number in range(counts):
                age_days = 2 if owner is customer_a else (15 if number == 0 else 3)
                created_at = now - timedelta(days=age_days)
                owner_ref = owner.name[-1]
                status, name, price, quantity, total = order_fixtures[(owner_ref, number)]
                order = Order(
                    customer=owner,
                    order_number=f"E2E-{owner_ref}-{number}",
                    status=status,
                    total_amount=Decimal(total),
                    created_at=created_at,
                    updated_at=created_at,
                )
                product = Product(sku=f"E2E-SKU-{owner_ref}-{number}", name=name, unit_price=Decimal(price))
                catalog[(owner_ref, number)] = product
                session.add(OrderItem(order=order, product=product, quantity=quantity,
                                      unit_price=Decimal(price), subtotal=Decimal(total)))
                user = customer_user_a if owner is customer_a else customer_user_b
                execution = AgentExecution(
                    customer=owner,
                    initiated_by_user_id=user.id,
                    status="PAUSED_FOR_APPROVAL" if number == 0 else "COMPLETED",
                    original_request="isolated dashboard fixture",
                    checkpoint_json="{}",
                    created_at=created_at,
                    updated_at=created_at,
                )
                session.add(execution)
                session.flush()
                if owner is customer_b and number == 1:
                    session.add_all(
                        [
                            VerificationRecord(
                                execution_id=execution.id,
                                customer_id=owner.id,
                                verification_type="READ_ONLY",
                                status="VERIFIED",
                                attempt_number=1,
                                verified_at=created_at,
                            ),
                            VerificationRecord(
                                execution_id=execution.id,
                                customer_id=owner.id,
                                verification_type="READ_ONLY",
                                status="INCONCLUSIVE",
                                attempt_number=2,
                                verified_at=created_at,
                            ),
                        ]
                    )
                amount, payment_status, refunds = financial_fixtures[(owner_ref, number)]
                payment = Payment(
                    order=order,
                    amount=Decimal(amount),
                    status=payment_status,
                    payment_reference=f"e2e-payment-{owner_ref}-{number}",
                    created_at=created_at + timedelta(minutes=1),
                )
                session.add(payment)
                for refund_number, (refund_amount, refund_status, reason) in enumerate(refunds, 2):
                    session.add(Refund(
                        payment=payment,
                        amount=Decimal(refund_amount),
                        status=refund_status,
                        refund_reference=f"e2e-refund-{owner_ref}-{number}-{refund_number}",
                        reason=reason,
                        created_at=created_at + timedelta(minutes=refund_number),
                    ))
        north = Warehouse(name="North Receiving", location="North Distribution Campus", created_at=now - timedelta(days=180))
        south = Warehouse(name="South Fulfillment", location="South Distribution Campus", created_at=now - timedelta(days=120))
        retired = Product(sku="ARCHIVE-LABEL", name="Archived cable marker", unit_price=Decimal("0.00"), is_active=False)
        sample = Product(sku="SAMPLE-ORGANIZER-ZERO-UNIT-PRICE", name="Desk organizer sample with extended product reference",
                         description="Single sample of the desk cable organizer.", unit_price=Decimal("0.00"))
        session.add_all([
            Inventory(product=catalog[("A", 0)], warehouse=north, quantity_available=12, quantity_reserved=3),
            Inventory(product=catalog[("A", 0)], warehouse=south, quantity_available=0, quantity_reserved=4),
            Inventory(product=catalog[("B", 0)], warehouse=north, quantity_available=0, quantity_reserved=0),
            Inventory(product=catalog[("B", 1)], warehouse=south, quantity_available=7, quantity_reserved=0),
            Inventory(product=retired, warehouse=north, quantity_available=1, quantity_reserved=0),
            sample,
        ])
        if history_fixture:
            for position, status in enumerate((
                "COMPLETED", "PAUSED_FOR_APPROVAL", "FAILED", "CANCELLED", "REQUIRES_APPROVAL",
                "ESCALATED", "RUNNING", "LIMIT_REACHED", "NEEDS_CLARIFICATION", "UNRESOLVED",
                "COMPLETED", "FAILED",
            )):
                created_at = now - timedelta(days=1, minutes=position)
                request = f"History A {status.lower().replace('_', ' ')}"
                if position == 0:
                    request = "History A completed\n<script>window.historyFixtureExecuted=true</script>\n" + ("Unbroken" * 110)
                session.add(AgentExecution(
                    customer=customer_a, initiated_by_user_id=customer_user_a.id,
                    status=status, original_request=request, checkpoint_json="{}",
                    created_at=created_at, updated_at=created_at + timedelta(minutes=1),
                ))
            customer_b_history = now - timedelta(hours=3)
            session.add(AgentExecution(
                customer=customer_b, initiated_by_user_id=customer_user_b.id,
                status="COMPLETED", original_request="History B private record", checkpoint_json="{}",
                created_at=customer_b_history, updated_at=customer_b_history,
            ))
        session.commit()

    with app.state.database.session() as session, session.begin():
        ingest_directory(session, policy_directory, app.state.embedding_provider)
    with app.state.database.session() as session:
        PolicyVectorIndex(settings.POLICY_INDEX_DIRECTORY, app.state.embedding_provider).rebuild(session)

    @app.get("/__playwright_identity", include_in_schema=False)
    async def identify() -> PlainTextResponse:
        return PlainTextResponse(os.environ["XF_E2E_IDENTITY"], headers={"Cache-Control": "no-store"})

    @app.get("/__playwright_resolution_state", include_in_schema=False)
    def resolution_state() -> dict:
        """Read only fictional test data in the dedicated temporary process."""
        with app.state.database.session() as session:
            inventory = session.scalar(select(Inventory).join(Product).where(Product.sku == "E2E-SKU-A-0"))
            return {
                "available": inventory.quantity_available if inventory else None,
                "reserved": inventory.quantity_reserved if inventory else None,
                "replacements": session.scalar(select(func.count(Replacement.id))) or 0,
                "approvals": session.scalar(select(func.count(ApprovalRequestRecord.id))) or 0,
                "executions": session.scalar(select(func.count(AgentExecution.id))) or 0,
                "refunds": session.scalar(select(func.count(Refund.id))) or 0,
                "verification": session.scalar(select(func.count(VerificationRecord.id))) or 0,
            }

    @app.post("/__playwright_expire_approval/{approval_id}", include_in_schema=False, status_code=204)
    def set_expiry(approval_id: UUID, x_fixture_identity: str = Header()) -> Response:
        """Advance one fictional approval to the expiry boundary without sleeping."""
        if x_fixture_identity != os.environ["XF_E2E_IDENTITY"]:
            raise HTTPException(404)
        with app.state.database.session() as session, session.begin():
            result = session.execute(
                update(ApprovalRequestRecord)
                .where(ApprovalRequestRecord.id == approval_id, ApprovalRequestRecord.status == "PENDING")
                .values(expires_at=datetime.now(UTC) - timedelta(seconds=1))
            )
            if result.rowcount != 1:
                raise HTTPException(404)
        return Response(status_code=204)

    @app.post("/__playwright_clear_refund_reservation", include_in_schema=False, status_code=204)
    def clear_refund_reservation(x_fixture_identity: str = Header()) -> Response:
        """Reject a fictional pre-existing reservation for the isolated full refund flow."""
        if x_fixture_identity != os.environ["XF_E2E_IDENTITY"]:
            raise HTTPException(404)
        with app.state.database.session() as session, session.begin():
            result = session.execute(
                update(Refund)
                .where(Refund.refund_reference == "e2e-refund-A-0-3", Refund.status == "APPROVED")
                .values(status="REJECTED")
            )
            if result.rowcount != 1:
                raise HTTPException(409)
        return Response(status_code=204)

    @app.post("/__playwright_history_assignment/{scope}", include_in_schema=False, status_code=204)
    def history_assignment(scope: str, x_fixture_identity: str = Header()) -> Response:
        """Change test-only assignments without replacing the approver's token."""
        if not history_fixture or x_fixture_identity != os.environ["XF_E2E_IDENTITY"] or scope not in {"A", "B", "AB", "empty"}:
            raise HTTPException(404)
        with app.state.database.session() as session, session.begin():
            operator = session.scalar(select(AppUser).where(AppUser.email == accounts["APPROVER"]["email"]))
            operator.scopes = [
                session.scalar(select(Customer).where(Customer.email == f"fixture-{letter.lower()}@example.test"))
                for letter in scope if letter in "AB"
            ]
        return Response(status_code=204)

    @app.post("/__playwright_verification_failure/{execution_id}", include_in_schema=False)
    def verification_failure(execution_id: UUID, x_fixture_identity: str = Header()) -> dict:
        """Recheck a deliberately broken replacement in the temporary history fixture only."""
        if not history_fixture or x_fixture_identity != os.environ["XF_E2E_IDENTITY"]:
            raise HTTPException(404)
        from backend.app.verification.contracts import VerificationRequest, VerificationType
        from backend.app.verification.service import VerificationService

        with app.state.database.session() as session, session.begin():
            verified = session.scalar(select(VerificationRecord).where(
                VerificationRecord.execution_id == execution_id,
                VerificationRecord.verification_type == "REPLACEMENT",
                VerificationRecord.status == "VERIFIED",
            ).order_by(VerificationRecord.verified_at.desc()))
            replacement = session.get(Replacement, verified.operation_id) if verified else None
            approval = session.scalar(select(ApprovalRequestRecord).where(
                ApprovalRequestRecord.execution_id == execution_id,
                ApprovalRequestRecord.status == "CONSUMED",
            ))
            allocations = list(session.scalars(select(ReplacementAllocation).where(
                ReplacementAllocation.replacement_id == replacement.id,
            ))) if replacement else []
            if verified is None or replacement is None or approval is None or not allocations:
                raise HTTPException(404)
            request = VerificationRequest(
                execution_id=execution_id, customer_id=verified.customer_id,
                verification_type=VerificationType.REPLACEMENT,
                operation_id=replacement.id, operation="process_replacement",
                resource_id=replacement.order_item_id, expected_quantity=replacement.quantity,
                idempotency_key=replacement.idempotency_key, approval_id=approval.id,
            )
            for allocation in allocations:
                session.delete(allocation)
        outcome = VerificationService(app.state.database).verify([request])[0]
        if outcome.status.value != "FAILED":
            raise RuntimeError("The isolated verifier did not detect the broken allocation.")
        return {"verification_id": str(outcome.verification_id), "status": outcome.status.value,
                "reason_code": outcome.reason_code}

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        Path("backend-port").write_text(str(listener.getsockname()[1]), encoding="ascii")
        uvicorn.Server(uvicorn.Config(app, access_log=False, log_level="warning")).run(
            sockets=[listener]
        )


if __name__ == "__main__":
    main()
