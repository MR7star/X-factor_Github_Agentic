"""F5.0 HTTP authorization and precision regressions using migrated temporary data."""

from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import TypeAdapter, ValidationError
from sqlalchemy import select

from backend.app.api.schemas.resources import ExactMoney
from backend.app.auth.security import hash_password
from backend.app.models import (
    AgentExecution, AppUser, Customer, Order, Payment, Refund, VerificationRecord,
)
from backend.tests.test_stage8_application import DEMO_CUSTOMER_IDS, configured_app, login


def auth(client, email="river@example.test", password="demo-password-123"):
    return {"Authorization": f"Bearer {login(client, email, password)}"}


def test_global_resource_authentication_denials_are_safe_and_revocation_is_enforced(tmp_path):
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        customer = auth(client)
        approver = auth(client, "approver@example.test", "approve-password-123")
        admin = auth(client, "admin@example.test", "admin-password-123")
        for path in ("products", "inventory", "warehouses"):
            url = f"/api/v1/resources/{path}"
            for headers in ({}, {"Authorization": "Bearer invalid"}):
                assert client.get(url, headers=headers).status_code == 401
            for headers in (customer, approver):
                denied = client.get(url, headers=headers)
                assert denied.status_code == 403
                assert denied.json() == {"detail": "This account is not authorized for this operation."}
            assert client.get(url, headers=admin).status_code == 200
            assert client.post(url, headers=admin, json={}).status_code == 405
        assert client.post("/api/v1/auth/logout", headers=admin).status_code == 204
        for path in ("products", "inventory", "warehouses"):
            assert client.get(f"/api/v1/resources/{path}", headers=admin).status_code == 401


def test_resource_lists_and_details_follow_ownership_and_multiple_or_empty_approver_scope(tmp_path):
    app = configured_app(tmp_path)
    with app.state.database.session() as session, session.begin():
        customers = [session.get(Customer, id) for id in DEMO_CUSTOMER_IDS]
        session.add_all([
            AppUser(email="second@example.test", password_hash=hash_password("second-password"),
                    role="CUSTOMER", customer_id=customers[1].id),
            AppUser(email="empty@example.test", password_hash=hash_password("empty-password"), role="APPROVER"),
            AppUser(email="multi@example.test", password_hash=hash_password("multi-password"),
                    role="APPROVER", scopes=customers),
        ])
        orders = session.scalars(select(Order)).all()
        owned = {str(c.id): {str(o.id) for o in orders if o.customer_id == c.id} for c in customers}
        for index, customer in enumerate(customers):
            execution = AgentExecution(customer_id=customer.id, status="COMPLETED",
                                       original_request=f"private-{index}", checkpoint_json='{"final_response":"done"}')
            session.add(execution)
            session.flush()
            session.add(VerificationRecord(execution_id=execution.id, customer_id=customer.id,
                                           verification_type="READ_ONLY", status="VERIFIED"))
        execution_ids = {str(row.customer_id): str(row.id) for row in session.scalars(select(AgentExecution))}
        for payment in session.scalars(select(Payment)):
            session.add(Refund(payment_id=payment.id, amount=Decimal("0.01"),
                               refund_reference=f"scope-{payment.id}", reason="fixture"))
    cases = [
        ("river@example.test", "demo-password-123", owned[str(customers[0].id)]),
        ("second@example.test", "second-password", owned[str(customers[1].id)]),
        ("approver@example.test", "approve-password-123", owned[str(customers[0].id)]),
        ("empty@example.test", "empty-password", set()),
        ("multi@example.test", "multi-password", set.union(*owned.values())),
        ("admin@example.test", "admin-password-123", set.union(*owned.values())),
    ]
    with TestClient(app) as client:
        for email, password, expected in cases:
            headers = auth(client, email, password)
            rows = client.get("/api/v1/resources/orders", headers=headers).json()
            assert {row["id"] for row in rows} == expected
            assert all("unit_price_exact" in item for row in rows for item in row["items"])
            for endpoint in ("payments", "refunds", "replacements"):
                related = client.get(f"/api/v1/resources/{endpoint}", headers=headers).json()
                assert all(row["order_id"] in expected for row in related)
                if endpoint == "refunds":
                    assert {row["order_id"] for row in related} == expected
            for order_id in set.union(*owned.values()):
                response = client.get(f"/api/v1/resources/orders/{order_id}", headers=headers)
                assert response.status_code == (200 if order_id in expected else 404)
            assert client.get(f"/api/v1/resources/orders/{uuid4()}", headers=headers).json() == {"detail": "Order was not found."}
            assert client.get("/api/v1/resources/orders/invalid", headers=headers).status_code == 422
            limited = client.get("/api/v1/resources/orders?limit=1", headers=headers).json()
            assert len(limited) == min(1, len(expected))
            assert all(row["id"] in expected for row in limited)
            for customer_id, execution_id in execution_ids.items():
                allowed = bool(owned[customer_id] & expected)
                for prefix in ("executions", "audit/executions", "verification/executions"):
                    response = client.get(f"/api/v1/{prefix}/{execution_id}", headers=headers)
                    assert response.status_code == (200 if allowed else 404)
            history = client.get("/api/v1/executions?limit=1", headers=headers).json()
            assert history["total"] == sum(bool(ids & expected) for ids in owned.values())
        assert client.get("/api/v1/resources/me", headers=auth(client)).json()["id"] == str(customers[0].id)


def test_every_resource_monetary_field_is_exact_in_http_and_openapi(tmp_path):
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        headers = auth(client, "admin@example.test", "admin-password-123")
        for amount in ("0.00", "0.01", "0.10", "0.20", "19.99", "92233720368547758.07"):
            with app.state.database.session() as session, session.begin():
                order = session.scalar(select(Order))
                order.total_amount = Decimal(amount)
                item = order.items[0]
                item.unit_price = item.subtotal = item.product.unit_price = Decimal(amount)
                payment = order.payments[0]
                # Payment/refund rules require positive amounts; zero is tested on product/order fields.
                positive = amount if amount != "0.00" else "0.01"
                payment.amount = Decimal(positive)
                refund = session.scalar(select(Refund).where(Refund.refund_reference == "precision-fixture"))
                if refund is None:
                    refund = Refund(payment=payment, refund_reference="precision-fixture", reason="fixture")
                    session.add(refund)
                refund.amount = Decimal(positive)
                order_id, product_id, payment_id, refund_id = map(str, (order.id, item.product_id, payment.id, refund.id))
                session.flush()
                refund_id = str(refund.id)
            detail = client.get(f"/api/v1/resources/orders/{order_id}", headers=headers).json()
            listed = client.get("/api/v1/resources/orders", headers=headers).json()
            assert detail == next(row for row in listed if row["id"] == order_id)
            assert detail["total_amount_exact"] == amount
            assert isinstance(detail["total_amount"], (int, float))
            line = detail["items"][0]
            assert line["unit_price_exact"] == line["subtotal_exact"] == amount
            for endpoint, id, field, exact in (
                ("products", product_id, "unit_price", amount),
                ("payments", payment_id, "amount", positive),
                ("refunds", refund_id, "amount", positive),
            ):
                row = next(r for r in client.get(f"/api/v1/resources/{endpoint}", headers=headers).json() if r["id"] == id)
                assert row[f"{field}_exact"] == exact
                assert isinstance(row[field], (int, float))
        schemas = app.openapi()["components"]["schemas"]
        for name, fields in {
            "ResourceOrder": ["total_amount"], "ResourceOrderItem": ["unit_price", "subtotal"],
            "ResourceProduct": ["unit_price"], "ResourcePayment": ["amount"], "ResourceRefund": ["amount"],
        }.items():
            for field in fields:
                schema = schemas[name]
                assert schema["properties"][field]["type"] == "number"
                assert schema["properties"][field + "_exact"]["type"] == "string"
                assert "pattern" in schema["properties"][field + "_exact"]
                assert field + "_exact" in schema["required"]


def test_exact_response_schema_rejects_noncanonical_values():
    adapter = TypeAdapter(ExactMoney)
    for value in ("1", "01.00", "1.234", "-0.01", "NaN", "1e2", 1.2):
        with pytest.raises(ValidationError):
            adapter.validate_python(value)


@pytest.mark.parametrize("role", ["CUSTOMER", "APPROVER", "ADMIN"])
def test_streamlit_enterprise_view_requests_only_role_available_resources(role, monkeypatch):
    from pathlib import Path
    from streamlit.testing.v1 import AppTest
    import frontend.api

    called = []

    def request(path, **kwargs):
        called.append(path)
        return [{"amount": 19.99, "amount_exact": "19.99"}]

    monkeypatch.setattr(frontend.api, "request", request)
    page = AppTest.from_file(str(Path(__file__).resolve().parents[2] / "frontend/pages/enterprise.py"))
    page.session_state["user"] = {"role": role, "email": "fictional@example.test"}
    page.session_state["access_token"] = "fictional-token"
    page.run(timeout=20)
    assert not page.exception
    for endpoint in ("products", "inventory", "warehouses"):
        assert (f"/api/v1/resources/{endpoint}" in called) == (role == "ADMIN")
    assert ("/api/v1/resources/me" in called) == (role == "CUSTOMER")
    assert any("amount_exact" in element.value and "19.99" in element.value for element in page.json)
