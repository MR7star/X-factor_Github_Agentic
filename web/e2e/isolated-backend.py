"""Run FastAPI for Playwright in the harness-owned working directory."""

import os
import json
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path
import socket

import uvicorn

from backend.app.core.config import get_settings


def main() -> None:
    settings = get_settings()
    directory = Path.cwd().resolve()
    if (
        not directory.name.startswith("xfactor-browser-")
        or settings.APP_ENV != "test"
        or settings.EXECUTION_MODE != "DEMO"
        or settings.DATABASE_URL != f"sqlite:///{(directory / 'auth.sqlite').as_posix()}"
        or Path(settings.POLICY_INDEX_DIRECTORY).resolve() != directory / "policy-index"
    ):
        raise RuntimeError("Playwright requires isolated DEMO settings.")

    from backend.app.auth.security import hash_password
    from backend.app.main import app
    from backend.app.models import (
        AgentExecution,
        AppUser,
        Customer,
        Inventory,
        Order,
        OrderItem,
        Payment,
        Product,
        Refund,
        VerificationRecord,
        Warehouse,
    )
    from starlette.responses import PlainTextResponse

    accounts = json.loads(os.environ["XF_E2E_ACCOUNTS"])
    if set(accounts) != {"CUSTOMER", "CUSTOMER_B", "APPROVER", "APPROVER_EMPTY", "ADMIN"}:
        raise RuntimeError("Playwright role accounts are incomplete.")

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
        session.commit()

    @app.get("/__playwright_identity", include_in_schema=False)
    async def identify() -> PlainTextResponse:
        return PlainTextResponse(os.environ["XF_E2E_IDENTITY"], headers={"Cache-Control": "no-store"})

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        Path("backend-port").write_text(str(listener.getsockname()[1]), encoding="ascii")
        uvicorn.Server(uvicorn.Config(app, access_log=False, log_level="warning")).run(
            sockets=[listener]
        )


if __name__ == "__main__":
    main()
