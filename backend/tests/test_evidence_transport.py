"""HTTP response boundaries for authorized execution evidence."""

import json
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
import jwt
import pytest
from pydantic import ValidationError
from sqlalchemy import func, select

from backend.app.auth.security import hash_password
from backend.app.core.config import Settings
from backend.app.db.base import utc_now
from backend.app.models import (
    AgentExecution, AppUser, ApprovalRequestRecord, Customer, ExecutionAuditEvent, VerificationRecord,
)
from backend.tests.test_stage8_application import configured_app, login


def test_production_settings_reject_debug_mode():
    with pytest.raises(ValidationError, match="DEBUG must be disabled in production"):
        Settings(_env_file=None, APP_ENV="production", AUTH_SIGNING_KEY="a" * 40, DEBUG=True)


def test_audit_and_verification_http_projection_preserves_evidence_without_internal_fields(tmp_path):
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        owner = {"Authorization": f"Bearer {login(client, 'river@example.test', 'demo-password-123')}"}
        created = client.post(
            "/api/v1/executions", headers={**owner, "Idempotency-Key": "transport-projection-01"},
            json={"request": "Show my recent orders."},
        )
        assert created.status_code == 201, created.text
        execution_id = created.json()["execution_id"]
        verification_id, approval_id, operation_id = uuid4(), uuid4(), uuid4()
        marker = "SECRET_SENTINEL_4821"
        with app.state.database.session() as session, session.begin():
            execution = session.get(AgentExecution, UUID(execution_id))
            assert execution is not None
            session.add(VerificationRecord(
                id=verification_id, execution_id=execution.id, customer_id=execution.customer_id,
                operation_id=operation_id, verification_type="REFUND", status="VERIFIED",
                evidence_json=json.dumps([
                    {"refund_id": str(uuid4()), "payment_id": str(uuid4()), "status": "PROCESSED",
                     "amount_minor_units": 9223372036854775807,
                     "idempotency_key": marker, "nested": {"api_key": marker},
                     "allocations": [{"inventory_id": marker}]},
                    {"processed_refunds_minor_units": 1234, "payment_amount_minor_units": 5678,
                     "current_data": {"customer_email": marker}},
                ]),
                policy_references_json=json.dumps([
                    {"policy_identifier": "REFUND-001", "version": "1", "section_identifier": "eligibility",
                     "chunk_identifier": "c1", "excerpt": marker, "source": marker,
                     "nested": {"secret": marker}},
                ]),
                approval_references_json=json.dumps([{"approval_id": str(approval_id), "secret": marker}]),
                reason_code="Traceback " + marker, attempt_number=2, verified_at=utc_now(),
            ))
            session.add(ApprovalRequestRecord(
                id=approval_id, execution_id=execution.id, customer_id=execution.customer_id,
                operation="process_replacement", canonical_payload_json=json.dumps({"secret": marker}),
                payload_hash="a" * 64, policy_evidence_refs_json="[]", status="PENDING",
                created_at=utc_now(), expires_at=utc_now() + timedelta(hours=1),
                trusted_approver_id=marker,
            ))
            sequence = session.scalar(select(func.max(ExecutionAuditEvent.sequence_number)).where(
                ExecutionAuditEvent.execution_id == execution.id,
            )) or 0
            session.add(ExecutionAuditEvent(
                execution_id=execution.id, sequence_number=sequence + 1,
                event_type="FUTURE_EVENT", actor_category="system", occurred_at=utc_now(),
                metadata_json=json.dumps({
                    "tool": "get_customer_orders", "status": "EXCEPTION: " + marker,
                    "error_code": "Traceback " + marker, "approval_id": str(approval_id),
                    "source_grant_id": marker, "call_id": marker, "api_key": marker,
                    "policy_references": [{"policy_identifier": "REFUND-001", "nested": {"secret": marker}}],
                    "nested": {"password": marker},
                }),
            ))
            second = session.scalar(select(Customer).where(Customer.id != execution.customer_id))
            assert second is not None
            session.add(AppUser(email="other@example.test", password_hash=hash_password("other-password-123"),
                                role="CUSTOMER", customer_id=second.id))
            session.add(AppUser(email="unassigned@example.test", password_hash=hash_password("other-password-123"),
                                role="APPROVER"))

        assigned = {"Authorization": f"Bearer {login(client, 'approver@example.test', 'approve-password-123')}"}
        admin = {"Authorization": f"Bearer {login(client, 'admin@example.test', 'admin-password-123')}"}
        other = {"Authorization": f"Bearer {login(client, 'other@example.test', 'other-password-123')}"}
        unassigned = {"Authorization": f"Bearer {login(client, 'unassigned@example.test', 'other-password-123')}"}
        for path in ("audit", "verification"):
            endpoint = f"/api/v1/{path}/executions/{execution_id}"
            for headers in (owner, assigned, admin):
                response = client.get(endpoint, headers=headers)
                assert response.status_code == 200, response.text
                body = response.json()
                assert marker not in response.text
                for forbidden in ("idempotency_key", "amount_minor_units", "current_data", "allocations",
                                  "source_grant_id", "call_id", "canonical_payload_json", "trusted_approver_id",
                                  "api_key", "nested", "excerpt"):
                    assert forbidden not in response.text
                records = body["results"] if path == "verification" else body["verification_results"]
                record = next(row for row in records if row["verification_id"] == str(verification_id))
                assert record["operation_id"] == str(operation_id)
                assert record["attempt_number"] == 2
                assert record["status"] == "VERIFIED"
                assert "reason_code" not in record
                assert record["evidence"][0]["refund_amount"] == "92233720368547758.07"
                assert record["evidence"][1]["processed_refunds_amount"] == "12.34"
                assert record["approval_references"] == [{"approval_id": str(approval_id)}]
                if path == "audit":
                    assert body["timeline"][-1]["event_type"] == "FUTURE_EVENT"
                    assert body["timeline"][-1]["metadata"]["tool"] == "get_customer_orders"
                    assert body["timeline"][-1]["metadata"]["approval_id"] == str(approval_id)
                    assert body["approvals"][0]["approval_id"] == str(approval_id)
                    assert [item["sequence_number"] for item in body["timeline"]] == sorted(
                        item["sequence_number"] for item in body["timeline"])
            assert client.get(endpoint).status_code == 401
            assert client.get(endpoint, headers=other).status_code == 404
            assert client.get(endpoint, headers=unassigned).status_code == 404
            assert client.get(f"/api/v1/{path}/executions/{uuid4()}", headers=admin).status_code == 404

        with app.state.database.session() as session, session.begin():
            approver = session.scalar(select(AppUser).where(AppUser.email == "approver@example.test"))
            assert approver is not None
            approver.scopes = []
        for path in ("audit", "verification"):
            assert client.get(f"/api/v1/{path}/executions/{execution_id}", headers=assigned).status_code == 404

        identity = client.get("/api/v1/auth/me", headers=owner).json()["id"]
        now = datetime.now(UTC)
        claims = {"sub": identity, "iat": now, "exp": now + timedelta(minutes=5), "ver": 0,
                  "iss": "xfactor-api", "aud": "xfactor-client"}
        secret = app.state.settings.AUTH_SIGNING_KEY.get_secret_value()
        for change in ({"iss": "wrong"}, {"aud": "wrong"}, {"sub": "not-a-uuid"},
                       {"ver": -1}, {"exp": now - timedelta(seconds=1)}):
            token = jwt.encode({**claims, **change}, secret, algorithm="HS256")
            assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401
        assert client.get("/api/v1/auth/me", headers={"Authorization": "Bearer malformed"}).status_code == 401
        assert client.post("/api/v1/auth/logout", headers=owner).status_code == 204
        assert client.get(f"/api/v1/audit/executions/{execution_id}", headers=owner).status_code == 401
