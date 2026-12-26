from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
import json
from threading import Barrier
from uuid import UUID, uuid4

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
import jwt
from sqlalchemy import func, select
from streamlit.testing.v1 import AppTest

from backend.app.auth.security import hash_password
from backend.app.agent.approvals import ApprovalService
from backend.app.audit.service import AuditService
from backend.app.core.config import Settings
from backend.app.db.base import utc_now
from backend.app.db.session import Database
from backend.app.main import create_app
from backend.app.models import (
    AgentExecution,
    AppUser,
    ApprovalRequestRecord,
    Customer,
    ExecutionAuditEvent,
    Inventory,
    Order,
    Payment,
    PolicyDocument,
    PolicyChunk,
    Refund,
    Replacement,
    VerificationRecord,
)
from backend.app.policy.embeddings import FakeEmbeddingProvider
from backend.app.policy.index import PolicyVectorIndex
from backend.app.policy.ingestion import ingest_directory
from backend.seed_demo import DEMO_CUSTOMER_IDS, seed_demo


ROOT = Path(__file__).resolve().parents[2]


def migrate(url: str, revision: str = "head") -> None:
    config = Config(str(ROOT / "alembic.ini"))
    config.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
    command.upgrade(config, revision)


def configured_app(tmp_path: Path):
    url = f"sqlite:///{(tmp_path / 'api-test.db').as_posix()}"
    migrate(url)
    database = Database(url)
    with database.session() as session:
        seed_demo(session)
    embedding_provider = FakeEmbeddingProvider()
    with database.session() as session, session.begin():
        ingest_directory(session, ROOT / "backend" / "policies", embedding_provider)
    index_root = tmp_path / "index"
    with database.session() as session:
        PolicyVectorIndex(index_root, embedding_provider).rebuild(session)
    with database.session() as session, session.begin():
        session.add(AppUser(email="river@example.test", password_hash=hash_password("demo-password-123"),
                            role="CUSTOMER", customer_id=DEMO_CUSTOMER_IDS[0]))
        approver = AppUser(email="approver@example.test", password_hash=hash_password("approve-password-123"),
                           role="APPROVER")
        approver.scopes = [session.get(Customer, DEMO_CUSTOMER_IDS[0])]
        session.add(approver)
        session.add(AppUser(email="admin@example.test", password_hash=hash_password("admin-password-123"),
                            role="ADMIN"))
    settings = Settings(_env_file=None, APP_ENV="test", DATABASE_URL=url,
                        AUTH_SIGNING_KEY="test-auth-signing-key-0123456789-abcdefgh",
                        EXECUTION_MODE="DEMO", POLICY_INDEX_DIRECTORY=str(index_root),
                        OPENAI_API_KEY=None, GEMINI_API_KEY=None)
    assert settings.OPENAI_API_KEY is None and settings.GEMINI_API_KEY is None
    assert Path(settings.POLICY_INDEX_DIRECTORY) == index_root
    return create_app(settings)


def login(client: TestClient, email: str, password: str) -> str:
    response = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200
    return response.json()["access_token"]


def test_authenticated_customer_can_read_account_and_submit_execution(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        token = login(client, "river@example.test", "demo-password-123")
        headers = {"Authorization": f"Bearer {token}"}
        assert client.get("/api/v1/resources/me", headers=headers).json()["email"] == "river@example.test"
        result = client.post("/api/v1/executions", headers={**headers, "Idempotency-Key": "orders-page-0001"},
                             json={"request": "Show my recent orders."})
        assert result.status_code == 201, result.text
        assert result.json()["status"] == "COMPLETED"
        replay = client.post("/api/v1/executions", headers={**headers, "Idempotency-Key": "orders-page-0001"},
                             json={"request": "Show my recent orders."})
        assert replay.status_code == 200
        assert replay.headers["Idempotency-Replayed"] == "true"
        assert replay.json()["execution_id"] == result.json()["execution_id"]
        conflict = client.post("/api/v1/executions", headers={**headers, "Idempotency-Key": "orders-page-0001"},
                               json={"request": "Different operation"})
        assert conflict.status_code == 409
        assert client.get("/api/v1/executions", headers=headers).json()["total"] == 1
        execution_id = result.json()["execution_id"]
        assert client.get(f"/api/v1/audit/executions/{execution_id}", headers=headers).status_code == 200


def test_concurrent_duplicate_submission_creates_one_execution(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        token = login(client, "river@example.test", "demo-password-123")
        headers = {"Authorization": f"Bearer {token}", "Idempotency-Key": "parallel-submit-01"}

        def submit():
            return client.post("/api/v1/executions", headers=headers,
                               json={"request": "Show my recent orders."})

        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(lambda _index: submit(), range(2)))
        assert all(response.status_code in {200, 201} for response in responses), [r.text for r in responses]
        assert len({response.json()["execution_id"] for response in responses}) == 1
        with app.state.database.session() as session:
            assert session.scalar(select(func.count(AgentExecution.id)).where(
                AgentExecution.submission_key == "parallel-submit-01")) == 1


def test_authentication_role_scope_and_expiration_behavior(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        assert client.get("/api/v1/resources/orders").status_code == 401
        token = login(client, "approver@example.test", "approve-password-123")
        headers = {"Authorization": f"Bearer {token}"}
        assert client.post("/api/v1/executions", headers=headers,
                           json={"request": "do work"}).status_code == 403
        assert client.get("/api/v1/approvals", headers=headers).status_code == 200
        assert client.get("/api/v1/dashboard/summary", headers=headers).status_code == 200
        customer_token = login(client, "river@example.test", "demo-password-123")
        customer_headers = {"Authorization": f"Bearer {customer_token}"}
        assert client.get("/api/v1/approvals", headers=customer_headers).status_code == 403
        with app.state.database.session() as session:
            another_customers_order = session.scalar(select(Order.id).where(Order.customer_id == DEMO_CUSTOMER_IDS[1]))
        assert client.get(f"/api/v1/resources/orders/{another_customers_order}",
                          headers=customer_headers).status_code == 404
        user_id = client.get("/api/v1/auth/me", headers=customer_headers).json()["id"]
        now = datetime.now(UTC)
        expired_token = jwt.encode({"sub": user_id, "iat": now - timedelta(days=2),
                                    "exp": now - timedelta(days=1)},
                                   "test-auth-signing-key-0123456789-abcdefgh", algorithm="HS256")
        assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {expired_token}"}).status_code == 401


def test_operational_catalog_inventory_and_warehouses_are_admin_only(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        customer = {"Authorization": f"Bearer {login(client, 'river@example.test', 'demo-password-123')}"}
        approver = {"Authorization": f"Bearer {login(client, 'approver@example.test', 'approve-password-123')}"}
        admin = {"Authorization": f"Bearer {login(client, 'admin@example.test', 'admin-password-123')}"}
        for endpoint in ("products", "inventory", "warehouses"):
            assert client.get(f"/api/v1/resources/{endpoint}", headers=customer).status_code == 403
            assert client.get(f"/api/v1/resources/{endpoint}", headers=approver).status_code == 403
            response = client.get(f"/api/v1/resources/{endpoint}", headers=admin)
            assert response.status_code == 200
            assert isinstance(response.json(), list)


def test_logout_revokes_all_existing_tokens(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        token = login(client, "river@example.test", "demo-password-123")
        headers = {"Authorization": f"Bearer {token}"}
        assert client.get("/api/v1/auth/me", headers=headers).status_code == 200
        assert client.post("/api/v1/auth/logout", headers=headers).status_code == 204
        assert client.get("/api/v1/auth/me", headers=headers).status_code == 401


def test_login_is_rate_limited_and_returns_retry_after(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        for _ in range(5):
            assert client.post("/api/v1/auth/login", json={
                "email": "locked-account@example.test", "password": "wrong-password",
            }).status_code == 401
        limited = client.post("/api/v1/auth/login", json={
            "email": "locked-account@example.test", "password": "wrong-password",
        })
        assert limited.status_code == 429
        assert 1 <= int(limited.headers["Retry-After"]) <= 900
        assert "password" not in limited.text.lower()


def test_auth_signing_secret_rejects_placeholders_outside_test() -> None:
    import pytest
    with pytest.raises(ValueError, match="unique secret"):
        Settings(_env_file=None, APP_ENV="development", AUTH_SIGNING_KEY="change-me-please-use-real-secret-123")
    with pytest.raises(ValueError, match="production"):
        Settings(_env_file=None, APP_ENV="production", AUTH_SIGNING_KEY=None)


def test_request_body_limit_returns_safe_413(tmp_path: Path) -> None:
    from backend.app.main import RequestBodyLimitMiddleware
    app = configured_app(tmp_path)
    app.add_middleware(RequestBodyLimitMiddleware, max_bytes=1024)
    with TestClient(app) as client:
        response = client.post("/api/v1/executions", content=b"x" * 2048,
                               headers={"Content-Type": "application/json"})
        assert response.status_code == 413
        assert response.json() == {"detail": "Request body is too large."}


def test_approval_replacement_resume_and_independent_verification(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        with app.state.database.session() as session:
            before = (
                session.scalar(select(func.sum(Inventory.quantity_available))) or 0,
                session.scalar(select(func.sum(Inventory.quantity_reserved))) or 0,
                session.scalar(select(func.count(Replacement.id))) or 0,
                session.scalar(select(func.count(ApprovalRequestRecord.id))) or 0,
                session.scalar(select(func.count(VerificationRecord.id))) or 0,
            )
        assert before == (7, 0, 0, 0, 0)
        customer_token = login(client, "river@example.test", "demo-password-123")
        customer_headers = {"Authorization": f"Bearer {customer_token}", "Idempotency-Key": "damaged-request-01"}
        submitted = client.post("/api/v1/executions", headers=customer_headers,
                                json={"request": "A damaged product needs replacement on DEMO-ORDER-REPLACE."})
        assert submitted.status_code == 201, submitted.text
        execution_id = submitted.json()["execution_id"]
        approval_id = submitted.json()["approval_id"]
        assert submitted.json()["status"] == "PAUSED_FOR_APPROVAL"
        customer_approval = client.get(f"/api/v1/executions/{execution_id}/approval", headers=customer_headers)
        assert customer_approval.status_code == 200
        assert customer_approval.json()["status"] == "PENDING"

        approver_token = login(client, "approver@example.test", "approve-password-123")
        approver_headers = {"Authorization": f"Bearer {approver_token}"}
        approval = client.get(f"/api/v1/approvals/{approval_id}", headers=approver_headers)
        assert approval.status_code == 200
        assert approval.json()["policy_evidence_references"]
        decision = client.post(f"/api/v1/approvals/{approval_id}/approve", headers=approver_headers,
                               json={"reason": "Policy and inventory reviewed."})
        assert decision.status_code == 200
        assert client.post(f"/api/v1/approvals/{approval_id}/approve", headers=approver_headers,
                           json={"reason": "Policy and inventory reviewed."}).status_code == 409
        assert client.post(f"/api/v1/approvals/{approval_id}/reject", headers=approver_headers,
                           json={"reason": "Conflicting decision."}).status_code == 409
        assert client.get(f"/api/v1/executions/{execution_id}/approval",
                          headers=customer_headers).json()["status"] == "APPROVED"
        resumed = client.post(f"/api/v1/executions/{execution_id}/resume", headers=customer_headers)
        assert resumed.status_code == 200, resumed.text
        assert resumed.json()["status"] == "COMPLETED"
        verification = client.get(f"/api/v1/verification/executions/{execution_id}", headers=customer_headers)
        assert verification.status_code == 200
        assert verification.json()["results"]
        assert all(item["status"] == "VERIFIED" for item in verification.json()["results"])
        timeline = client.get(f"/api/v1/audit/executions/{execution_id}", headers=customer_headers).json()
        types = [event["event_type"] for event in timeline["timeline"]]
        assert {"APPROVAL_GRANTED", "OPERATION_COMMITTED", "VERIFICATION_PERFORMED", "EXECUTION_COMPLETED"} <= set(types)
        assert "Replacement stock was reserved" in resumed.json()["final_response"]
        assert client.post(f"/api/v1/approvals/{approval_id}/approve", headers=approver_headers,
                           json={"reason": "Late duplicate."}).status_code == 409
        with app.state.database.session() as session:
            after = (
                session.scalar(select(func.sum(Inventory.quantity_available))) or 0,
                session.scalar(select(func.sum(Inventory.quantity_reserved))) or 0,
                session.scalar(select(func.count(Replacement.id))) or 0,
                session.scalar(select(func.count(ApprovalRequestRecord.id))) or 0,
                session.scalar(select(func.count(VerificationRecord.id))) or 0,
            )
        assert after == (6, 1, 1, 1, 1)


def test_approval_queue_omits_expired_pending_records_without_mutating_status(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        customer = {"Authorization": f"Bearer {login(client, 'river@example.test', 'demo-password-123')}"}
        approver = {"Authorization": f"Bearer {login(client, 'approver@example.test', 'approve-password-123')}"}
        submitted = client.post("/api/v1/executions", headers=customer,
                                json={"request": "A damaged product needs replacement on DEMO-ORDER-REPLACE."})
        assert submitted.status_code == 201
        approval_id = UUID(submitted.json()["approval_id"])
        with app.state.database.session() as session, session.begin():
            session.get(ApprovalRequestRecord, approval_id).expires_at = utc_now() - timedelta(seconds=1)
        queue = client.get("/api/v1/approvals", headers=approver)
        assert queue.status_code == 200
        assert all(item["approval_id"] != str(approval_id) for item in queue.json())
        with app.state.database.session() as session:
            assert session.get(ApprovalRequestRecord, approval_id).status == "PENDING"


def test_assignment_removal_before_decision_transaction_denies_stale_approver(
    tmp_path: Path, monkeypatch,
) -> None:
    from backend.app.agent.service import AgentService

    app = configured_app(tmp_path)
    with TestClient(app) as client:
        customer = {"Authorization": f"Bearer {login(client, 'river@example.test', 'demo-password-123')}"}
        approver = {"Authorization": f"Bearer {login(client, 'approver@example.test', 'approve-password-123')}"}
        submitted = client.post("/api/v1/executions", headers=customer,
                                json={"request": "A damaged product needs replacement on DEMO-ORDER-REPLACE."})
        assert submitted.status_code == 201
        approval_id = UUID(submitted.json()["approval_id"])
        original = AgentService.approve

        def remove_scope_before_decision(self, approval_id, *, caller, reason=""):
            with app.state.database.session() as session, session.begin():
                actor = session.scalar(select(AppUser).where(AppUser.email == "approver@example.test"))
                actor.scopes.clear()
            return original(self, approval_id, caller=caller, reason=reason)

        monkeypatch.setattr(AgentService, "approve", remove_scope_before_decision)
        response = client.post(f"/api/v1/approvals/{approval_id}/approve", headers=approver,
                               json={"reason": "Review completed."})
        assert response.status_code == 404
        with app.state.database.session() as session:
            assert session.get(ApprovalRequestRecord, approval_id).status == "PENDING"
            assert session.scalar(select(func.count(ApprovalRequestRecord.id)).where(
                ApprovalRequestRecord.id == approval_id,
                ApprovalRequestRecord.trusted_approver_id.is_not(None),
            )) == 0


def test_approval_decision_rejects_client_supplied_actor_fields(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        customer = {"Authorization": f"Bearer {login(client, 'river@example.test', 'demo-password-123')}"}
        approver = {"Authorization": f"Bearer {login(client, 'approver@example.test', 'approve-password-123')}"}
        submitted = client.post("/api/v1/executions", headers=customer,
                                json={"request": "A damaged product needs replacement on DEMO-ORDER-REPLACE."})
        assert submitted.status_code == 201
        approval_id = UUID(submitted.json()["approval_id"])
        response = client.post(f"/api/v1/approvals/{approval_id}/approve", headers=approver,
                               json={"reason": "Reviewed.", "approver_id": str(uuid4())})
        assert response.status_code == 422
        with app.state.database.session() as session:
            assert session.get(ApprovalRequestRecord, approval_id).status == "PENDING"


def test_approval_openapi_declares_explicit_queue_detail_and_decision_schemas(tmp_path: Path) -> None:
    schema = configured_app(tmp_path).openapi()
    paths = schema["paths"]
    queue = paths["/api/v1/approvals"]["get"]["responses"]["200"]["content"]["application/json"]["schema"]
    detail = paths["/api/v1/approvals/{approval_id}"]["get"]["responses"]["200"]["content"]["application/json"]["schema"]
    decision = paths["/api/v1/approvals/{approval_id}/approve"]["post"]["responses"]["200"]["content"]["application/json"]["schema"]
    assert queue["items"]["$ref"].endswith("/ApprovalQueueView")
    assert detail["$ref"].endswith("/ApprovalQueueView")
    assert decision["$ref"].endswith("/ApprovalDecisionView")
    assert paths["/api/v1/auth/signup"]["post"]["responses"]["201"]["content"]["application/json"]["schema"]["$ref"].endswith("/UserResponse")
    assert len([operation for path in paths.values() for operation in path if operation in {"get", "post", "put", "patch", "delete"}]) == 34


def test_approval_queue_detail_decision_resume_and_cancel_scope_matrix(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with app.state.database.session() as session, session.begin():
        session.add(AppUser(email="avery-approval@example.test", password_hash=hash_password("demo-password-123"),
                            role="CUSTOMER", customer_id=DEMO_CUSTOMER_IDS[1]))
        session.add(AppUser(email="empty-approval@example.test", password_hash=hash_password("approve-password-123"),
                            role="APPROVER"))
        other = AppUser(email="other-approval@example.test", password_hash=hash_password("approve-password-123"),
                        role="APPROVER")
        other.scopes = [session.get(Customer, DEMO_CUSTOMER_IDS[1])]
        session.add(other)
        multi = AppUser(email="multi-approval@example.test", password_hash=hash_password("approve-password-123"),
                        role="APPROVER")
        multi.scopes = [session.get(Customer, customer_id) for customer_id in DEMO_CUSTOMER_IDS]
        session.add(multi)
    with TestClient(app) as client:
        accounts = {
            "owner": ("river@example.test", "demo-password-123"),
            "other_customer": ("avery-approval@example.test", "demo-password-123"),
            "assigned": ("approver@example.test", "approve-password-123"),
            "empty": ("empty-approval@example.test", "approve-password-123"),
            "other_approver": ("other-approval@example.test", "approve-password-123"),
            "multi": ("multi-approval@example.test", "approve-password-123"),
            "admin": ("admin@example.test", "admin-password-123"),
        }
        headers = {key: {"Authorization": f"Bearer {login(client, *value)}"} for key, value in accounts.items()}
        submitted = client.post("/api/v1/executions", headers=headers["owner"],
                                json={"request": "A damaged product needs replacement on DEMO-ORDER-REPLACE."})
        assert submitted.status_code == 201
        execution_id, approval_id = submitted.json()["execution_id"], submitted.json()["approval_id"]
        detail = f"/api/v1/approvals/{approval_id}"
        queue = "/api/v1/approvals"
        for actor in ("assigned", "multi", "admin"):
            assert any(item["approval_id"] == approval_id for item in client.get(queue, headers=headers[actor]).json())
            assert client.get(detail, headers=headers[actor]).status_code == 200
        for actor in ("empty", "other_approver"):
            assert client.get(queue, headers=headers[actor]).json() == []
            assert client.get(detail, headers=headers[actor]).status_code == 404
            assert client.post(detail + "/approve", headers=headers[actor], json={}).status_code == 404
        for actor in ("owner", "other_customer"):
            assert client.get(queue, headers=headers[actor]).status_code == 403
            assert client.get(detail, headers=headers[actor]).status_code == 403
            assert client.post(detail + "/approve", headers=headers[actor], json={}).status_code == 403
            assert client.post(detail + "/reject", headers=headers[actor], json={}).status_code == 403
        assert client.get(queue).status_code == 401
        assert client.get(detail).status_code == 401
        assert client.post(detail + "/approve", json={}).status_code == 401
        assert client.get(f"/api/v1/executions/{execution_id}/approval", headers=headers["owner"]).status_code == 200
        assert client.get(f"/api/v1/executions/{execution_id}/approval", headers=headers["other_customer"]).status_code == 404
        assert client.post(f"/api/v1/executions/{execution_id}/resume", headers=headers["owner"]).status_code == 409
        assert client.post(f"/api/v1/executions/{execution_id}/resume", headers=headers["other_customer"]).status_code == 404
        for actor in ("assigned", "admin"):
            assert client.post(f"/api/v1/executions/{execution_id}/resume", headers=headers[actor]).status_code == 403
            assert client.post(f"/api/v1/executions/{execution_id}/cancel", headers=headers[actor]).status_code == 403
        assert client.post(f"/api/v1/executions/{execution_id}/cancel", headers=headers["other_customer"]).status_code == 404
        assert client.post("/api/v1/auth/logout", headers=headers["assigned"]).status_code == 204
        assert client.get(queue, headers=headers["assigned"]).status_code == 401
        with app.state.database.session() as session:
            assert session.get(ApprovalRequestRecord, UUID(approval_id)).status == "PENDING"
            assert session.get(AgentExecution, UUID(execution_id)).status == "PAUSED_FOR_APPROVAL"
        other_submission = client.post("/api/v1/executions", headers=headers["other_customer"],
                                       json={"request": "Refund the eligible DEMO-PAY-REFUND payment."})
        assert other_submission.status_code == 201
        other_approval_id = other_submission.json()["approval_id"]
        assert other_approval_id
        assert {item["approval_id"] for item in client.get(queue, headers=headers["multi"]).json()} == {
            approval_id, other_approval_id,
        }
        assert {item["approval_id"] for item in client.get(queue, headers=headers["other_approver"]).json()} == {
            other_approval_id,
        }


def test_approval_decision_validation_preserves_optional_reason_and_rejects_malformed_input(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        customer = {"Authorization": f"Bearer {login(client, 'river@example.test', 'demo-password-123')}"}
        approver = {"Authorization": f"Bearer {login(client, 'approver@example.test', 'approve-password-123')}"}
        submitted = client.post("/api/v1/executions", headers=customer,
                                json={"request": "A damaged product needs replacement on DEMO-ORDER-REPLACE."})
        assert submitted.status_code == 201
        approval_id = UUID(submitted.json()["approval_id"])
        path = f"/api/v1/approvals/{approval_id}/approve"
        for data in ({"reason": "x" * 1001}, {"decision": "APPROVED"}, {"reason": 123}):
            assert client.post(path, headers=approver, json=data).status_code == 422
        assert client.post(path, headers={**approver, "Content-Type": "application/json"},
                           content="{").status_code == 422
        assert client.post("/api/v1/approvals/not-a-uuid/approve", headers=approver, json={}).status_code == 422
        with app.state.database.session() as session:
            assert session.get(ApprovalRequestRecord, approval_id).status == "PENDING"
        accepted = client.post(path, headers=approver, json={"reason": "  "})
        assert accepted.status_code == 200
        assert accepted.json()["status"] == "APPROVED"
        assert accepted.json()["decision_reason"] is None


def test_approval_reads_conceal_customer_execution_binding_mismatch(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with app.state.database.session() as session, session.begin():
        other = AppUser(email="binding-approver@example.test", password_hash=hash_password("approve-password-123"),
                        role="APPROVER")
        other.scopes = [session.get(Customer, DEMO_CUSTOMER_IDS[1])]
        session.add(other)
    with TestClient(app) as client:
        customer = {"Authorization": f"Bearer {login(client, 'river@example.test', 'demo-password-123')}"}
        assigned = {"Authorization": f"Bearer {login(client, 'approver@example.test', 'approve-password-123')}"}
        other = {"Authorization": f"Bearer {login(client, 'binding-approver@example.test', 'approve-password-123')}"}
        submitted = client.post("/api/v1/executions", headers=customer,
                                json={"request": "A damaged product needs replacement on DEMO-ORDER-REPLACE."})
        assert submitted.status_code == 201
        approval_id = UUID(submitted.json()["approval_id"])
        with app.state.database.session() as session, session.begin():
            session.get(ApprovalRequestRecord, approval_id).customer_id = DEMO_CUSTOMER_IDS[1]
        for headers in (assigned, other):
            assert client.get(f"/api/v1/approvals/{approval_id}", headers=headers).status_code == 404
            assert all(item["approval_id"] != str(approval_id) for item in client.get(
                "/api/v1/approvals", headers=headers,
            ).json())


def test_pending_rejected_and_expired_resumes_are_conflicts_without_enterprise_effects(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        customer = {"Authorization": f"Bearer {login(client, 'river@example.test', 'demo-password-123')}"}
        approver = {"Authorization": f"Bearer {login(client, 'approver@example.test', 'approve-password-123')}"}
        with app.state.database.session() as session:
            before_replacements = session.scalar(select(func.count(Replacement.id)))
            before_available = session.scalar(select(func.sum(Inventory.quantity_available)))
            before_reserved = session.scalar(select(func.sum(Inventory.quantity_reserved)))
        assert (before_replacements, before_available, before_reserved) == (0, 7, 0)
        for case in ("pending", "rejected", "expired"):
            submitted = client.post("/api/v1/executions", headers=customer,
                                    json={"request": "A damaged product needs replacement on DEMO-ORDER-REPLACE."})
            assert submitted.status_code == 201
            execution_id, approval_id = submitted.json()["execution_id"], submitted.json()["approval_id"]
            if case == "rejected":
                assert client.post(f"/api/v1/approvals/{approval_id}/reject", headers=approver,
                                   json={"reason": "Declined."}).status_code == 200
                assert client.post(f"/api/v1/approvals/{approval_id}/reject", headers=approver,
                                   json={"reason": "Declined."}).status_code == 409
                assert client.post(f"/api/v1/approvals/{approval_id}/approve", headers=approver,
                                   json={"reason": "Conflicting."}).status_code == 409
            elif case == "expired":
                with app.state.database.session() as session, session.begin():
                    session.get(ApprovalRequestRecord, UUID(approval_id)).expires_at = utc_now() - timedelta(seconds=1)
            response = client.post(f"/api/v1/executions/{execution_id}/resume", headers=customer)
            assert response.status_code == 409, (case, response.text)
            with app.state.database.session() as session:
                approval = session.get(ApprovalRequestRecord, UUID(approval_id))
                execution = session.get(AgentExecution, UUID(execution_id))
                assert approval.status == {"pending": "PENDING", "rejected": "REJECTED", "expired": "EXPIRED"}[case]
                assert execution.status == {"pending": "PAUSED_FOR_APPROVAL", "rejected": "ESCALATED", "expired": "ESCALATED"}[case]
                assert session.scalar(select(func.count(Replacement.id))) == before_replacements
                assert session.scalar(select(func.sum(Inventory.quantity_available))) == before_available
                assert session.scalar(select(func.sum(Inventory.quantity_reserved))) == before_reserved
                assert session.scalar(select(func.count(VerificationRecord.id))) == 0
            if case == "expired":
                assert client.post(f"/api/v1/approvals/{approval_id}/approve", headers=approver,
                                   json={"reason": "Too late."}).status_code == 409


def test_distinct_approver_and_admin_decision_races_commit_one_terminal_choice(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with app.state.database.session() as session, session.begin():
        second = AppUser(email="second-approver@example.test", password_hash=hash_password("approve-password-123"),
                         role="APPROVER")
        second.scopes = [session.get(Customer, DEMO_CUSTOMER_IDS[0])]
        session.add(second)
    with TestClient(app) as client:
        customer = {"Authorization": f"Bearer {login(client, 'river@example.test', 'demo-password-123')}"}
        actors = {
            "first": {"Authorization": f"Bearer {login(client, 'approver@example.test', 'approve-password-123')}"},
            "second": {"Authorization": f"Bearer {login(client, 'second-approver@example.test', 'approve-password-123')}"},
            "admin": {"Authorization": f"Bearer {login(client, 'admin@example.test', 'admin-password-123')}"},
        }
        actor_ids = {key: client.get("/api/v1/auth/me", headers=value).json()["id"] for key, value in actors.items()}
        for left, right in (("first", "second"), ("first", "admin"), ("admin", "second")):
            submitted = client.post("/api/v1/executions", headers=customer,
                                    json={"request": "A damaged product needs replacement on DEMO-ORDER-REPLACE."})
            assert submitted.status_code == 201
            execution_id, approval_id = submitted.json()["execution_id"], submitted.json()["approval_id"]
            action = {left: "approve", right: "reject" if right == "admin" else "approve"}
            barrier = Barrier(2)

            def decide(actor: str):
                barrier.wait(timeout=10)
                return actor, client.post(f"/api/v1/approvals/{approval_id}/{action[actor]}",
                                          headers=actors[actor], json={"reason": "Concurrent review."})

            with ThreadPoolExecutor(max_workers=2) as pool:
                responses = list(pool.map(decide, (left, right)))
            assert sorted(response.status_code for _, response in responses) == [200, 409]
            winner = next(actor for actor, response in responses if response.status_code == 200)
            with app.state.database.session() as session:
                approval = session.get(ApprovalRequestRecord, UUID(approval_id))
                execution = session.get(AgentExecution, UUID(execution_id))
                assert approval.status == ("APPROVED" if action[winner] == "approve" else "REJECTED")
                assert approval.trusted_approver_id == actor_ids[winner]
                assert execution.status == ("PAUSED_FOR_APPROVAL" if approval.status == "APPROVED" else "ESCALATED")
                assert session.scalar(select(func.count(ExecutionAuditEvent.id)).where(
                    ExecutionAuditEvent.execution_id == UUID(execution_id),
                    ExecutionAuditEvent.event_type.in_(("APPROVAL_GRANTED", "APPROVAL_REJECTED")),
                )) == 1
                assert session.scalar(select(func.count(Replacement.id))) == 0


def test_approval_decision_audit_failure_rolls_back_decision_and_execution(tmp_path: Path, monkeypatch) -> None:
    app = configured_app(tmp_path)
    with TestClient(app, raise_server_exceptions=False) as client:
        customer = {"Authorization": f"Bearer {login(client, 'river@example.test', 'demo-password-123')}"}
        approver = {"Authorization": f"Bearer {login(client, 'approver@example.test', 'approve-password-123')}"}
        submitted = client.post("/api/v1/executions", headers=customer,
                                json={"request": "A damaged product needs replacement on DEMO-ORDER-REPLACE."})
        assert submitted.status_code == 201
        execution_id, approval_id = UUID(submitted.json()["execution_id"]), UUID(submitted.json()["approval_id"])
        original_append = AuditService.append_in_session

        def fail_approval_audit(session, **kwargs):
            if kwargs["event_type"] == "APPROVAL_GRANTED":
                raise RuntimeError("injected audit persistence failure")
            return original_append(session, **kwargs)

        monkeypatch.setattr(AuditService, "append_in_session", staticmethod(fail_approval_audit))
        response = client.post(f"/api/v1/approvals/{approval_id}/approve", headers=approver,
                               json={"reason": "Reviewed."})
        assert response.status_code == 500
        assert "injected audit persistence failure" not in response.text
        with app.state.database.session() as session:
            approval = session.get(ApprovalRequestRecord, approval_id)
            execution = session.get(AgentExecution, execution_id)
            assert approval.status == "PENDING"
            assert approval.decision_at is None
            assert approval.trusted_approver_id is None
            assert execution.status == "PAUSED_FOR_APPROVAL"
            assert session.scalar(select(func.count(ExecutionAuditEvent.id)).where(
                ExecutionAuditEvent.execution_id == execution_id,
                ExecutionAuditEvent.event_type == "APPROVAL_GRANTED",
            )) == 0


def test_decision_racing_with_expiration_persists_one_expired_outcome(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        customer = {"Authorization": f"Bearer {login(client, 'river@example.test', 'demo-password-123')}"}
        approver = {"Authorization": f"Bearer {login(client, 'approver@example.test', 'approve-password-123')}"}
        submitted = client.post("/api/v1/executions", headers=customer,
                                json={"request": "A damaged product needs replacement on DEMO-ORDER-REPLACE."})
        assert submitted.status_code == 201
        execution_id, approval_id = UUID(submitted.json()["execution_id"]), UUID(submitted.json()["approval_id"])
        with app.state.database.session() as session, session.begin():
            session.get(ApprovalRequestRecord, approval_id).expires_at = utc_now() - timedelta(seconds=1)
        barrier = Barrier(2)

        def decide():
            barrier.wait(timeout=10)
            return client.post(f"/api/v1/approvals/{approval_id}/approve", headers=approver, json={})

        def expire():
            barrier.wait(timeout=10)
            return ApprovalService(app.state.database).expire_pending()

        with ThreadPoolExecutor(max_workers=2) as pool:
            decision_future = pool.submit(decide)
            expiry_future = pool.submit(expire)
            decision, expired_count = decision_future.result(), expiry_future.result()
        assert decision.status_code in {200, 409}
        if decision.status_code == 200:
            assert decision.json()["status"] == "EXPIRED"
        assert expired_count in {0, 1}
        with app.state.database.session() as session:
            assert session.get(ApprovalRequestRecord, approval_id).status == "EXPIRED"
            assert session.get(AgentExecution, execution_id).status == "ESCALATED"
            assert session.scalar(select(func.count(ExecutionAuditEvent.id)).where(
                ExecutionAuditEvent.execution_id == execution_id,
                ExecutionAuditEvent.event_type == "APPROVAL_EXPIRED",
            )) == 1
            assert session.scalar(select(func.count(Replacement.id))) == 0


def test_rejection_racing_with_customer_cancellation_has_one_terminal_state(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        customer = {"Authorization": f"Bearer {login(client, 'river@example.test', 'demo-password-123')}"}
        approver = {"Authorization": f"Bearer {login(client, 'approver@example.test', 'approve-password-123')}"}
        submitted = client.post("/api/v1/executions", headers=customer,
                                json={"request": "A damaged product needs replacement on DEMO-ORDER-REPLACE."})
        assert submitted.status_code == 201
        execution_id, approval_id = UUID(submitted.json()["execution_id"]), UUID(submitted.json()["approval_id"])
        barrier = Barrier(2)

        def reject():
            barrier.wait(timeout=10)
            return client.post(f"/api/v1/approvals/{approval_id}/reject", headers=approver,
                               json={"reason": "Declined."})

        def cancel():
            barrier.wait(timeout=10)
            return client.post(f"/api/v1/executions/{execution_id}/cancel", headers=customer)

        with ThreadPoolExecutor(max_workers=2) as pool:
            reject_future = pool.submit(reject)
            cancel_future = pool.submit(cancel)
            rejected, cancelled = reject_future.result(), cancel_future.result()
        assert (rejected.status_code, cancelled.status_code) in {(200, 404), (409, 204)}
        with app.state.database.session() as session:
            approval = session.get(ApprovalRequestRecord, approval_id)
            execution = session.get(AgentExecution, execution_id)
            if rejected.status_code == 200:
                assert (approval.status, execution.status) == ("REJECTED", "ESCALATED")
            else:
                assert (approval.status, execution.status) == ("CANCELLED", "CANCELLED")
            assert session.scalar(select(func.count(Replacement.id))) == 0


def test_concurrent_approval_decisions_allow_exactly_one_winner(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        customer_token = login(client, "river@example.test", "demo-password-123")
        submission = client.post("/api/v1/executions",
            headers={"Authorization": f"Bearer {customer_token}", "Idempotency-Key": "approve-race-0001"},
            json={"request": "A damaged product needs replacement on DEMO-ORDER-REPLACE."})
        approval_id = submission.json()["approval_id"]
        approver_token = login(client, "approver@example.test", "approve-password-123")
        headers = {"Authorization": f"Bearer {approver_token}"}

        def decide(_index: int):
            return client.post(f"/api/v1/approvals/{approval_id}/approve", headers=headers,
                               json={"reason": "Concurrent decision test."})

        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(decide, range(2)))
        assert sorted(response.status_code for response in responses) == [200, 409]
        with app.state.database.session() as session:
            approval = session.get(ApprovalRequestRecord, UUID(approval_id))
            assert approval.status == "APPROVED"


def test_oos_refund_alternative_rejection_does_not_mutate_payment(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        customer_token = login(client, "river@example.test", "demo-password-123")
        customer_headers = {"Authorization": f"Bearer {customer_token}", "Idempotency-Key": "oos-request-001"}
        submitted = client.post("/api/v1/executions", headers=customer_headers,
            json={"request": "The damaged product on DEMO-ORDER-OOS should be replaced."})
        assert submitted.status_code == 201, submitted.text
        approval_id = submitted.json()["approval_id"]
        approver_token = login(client, "approver@example.test", "approve-password-123")
        approver_headers = {"Authorization": f"Bearer {approver_token}"}
        pending = client.get(f"/api/v1/approvals/{approval_id}", headers=approver_headers).json()
        assert pending["operation"] == "process_refund"
        payment_id = UUID(pending["payload"]["resource_id"])
        rejected = client.post(f"/api/v1/approvals/{approval_id}/reject", headers=approver_headers,
                              json={"reason": "Declined for the demonstration."})
        assert rejected.status_code == 200
        with app.state.database.session() as session:
            payment = session.get(Payment, payment_id)
            assert payment.status == "CAPTURED"
            assert session.scalar(select(Replacement.id).join(Replacement.order_item).join(Order).where(
                Order.order_number == "DEMO-ORDER-OOS")) is None


def test_oos_refund_approval_resume_and_verification(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        customer_token = login(client, "river@example.test", "demo-password-123")
        customer_headers = {"Authorization": f"Bearer {customer_token}", "Idempotency-Key": "oos-refund-accept-01"}
        submitted = client.post("/api/v1/executions", headers=customer_headers,
            json={"request": "The damaged product on DEMO-ORDER-OOS cannot be replaced; please refund it."})
        assert submitted.status_code == 201, submitted.text
        execution_id, approval_id = submitted.json()["execution_id"], submitted.json()["approval_id"]
        assert submitted.json()["status"] == "PAUSED_FOR_APPROVAL"
        approver_token = login(client, "approver@example.test", "approve-password-123")
        approver_headers = {"Authorization": f"Bearer {approver_token}"}
        approved = client.post(f"/api/v1/approvals/{approval_id}/approve", headers=approver_headers,
                               json={"reason": "Approved for the synthetic demo scenario."})
        assert approved.status_code == 200, approved.text
        resumed = client.post(f"/api/v1/executions/{execution_id}/resume", headers=customer_headers)
        assert resumed.status_code == 200, resumed.text
        assert resumed.json()["status"] == "COMPLETED"
        assert "simulated refund" in resumed.json()["final_response"].lower()
        verification = client.get(f"/api/v1/verification/executions/{execution_id}", headers=customer_headers)
        assert verification.status_code == 200
        assert verification.json()["results"][0]["status"] == "VERIFIED"
        with app.state.database.session() as session:
            payment = session.scalar(select(Payment).where(Payment.payment_reference == "DEMO-PAY-OOS"))
            assert payment.status == "REFUNDED"
            assert payment.refunds


def test_customer_can_cancel_pending_execution(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        token = login(client, "river@example.test", "demo-password-123")
        headers = {"Authorization": f"Bearer {token}", "Idempotency-Key": "cancel-request-001"}
        submitted = client.post("/api/v1/executions", headers=headers,
            json={"request": "A damaged product needs replacement on DEMO-ORDER-REPLACE."})
        execution_id, approval_id = submitted.json()["execution_id"], submitted.json()["approval_id"]
        cancelled = client.post(f"/api/v1/executions/{execution_id}/cancel", headers=headers)
        assert cancelled.status_code == 204
        approval = client.get(f"/api/v1/executions/{execution_id}/approval", headers=headers)
        assert approval.json()["approval_id"] == approval_id
        assert approval.json()["status"] == "CANCELLED"
        assert client.get(f"/api/v1/executions/{execution_id}", headers=headers).json()["status"] == "CANCELLED"


def test_approver_cannot_approve_their_own_execution(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    db = app.state.database
    with db.session() as session:
        approver_id = session.scalar(select(AppUser.id).where(AppUser.email == "approver@example.test"))
    execution_id, approval_id = uuid4(), uuid4()
    with db.session() as session, session.begin():
        session.add(AgentExecution(
            id=execution_id, customer_id=DEMO_CUSTOMER_IDS[0], initiated_by_user_id=approver_id,
            status="PAUSED_FOR_APPROVAL", original_request="Request my own action", checkpoint_json="{}",
            current_step="await_approval", pending_approval_id=approval_id,
        ))
        session.add(ApprovalRequestRecord(
            id=approval_id, execution_id=execution_id, customer_id=DEMO_CUSTOMER_IDS[0],
            operation="process_refund", canonical_payload_json=json.dumps({"amount": "1.00"}),
            payload_hash="a" * 64, status="PENDING", expires_at=utc_now() + timedelta(minutes=10),
        ))
    with TestClient(app) as client:
        token = login(client, "approver@example.test", "approve-password-123")
        response = client.post(f"/api/v1/approvals/{approval_id}/approve",
                               headers={"Authorization": f"Bearer {token}"}, json={"reason": "reviewed"})
        assert response.status_code == 403


def test_database_readiness_and_sensitive_error_handling(tmp_path: Path, monkeypatch) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        ready = client.get("/health/ready")
        assert ready.status_code == 200
        assert ready.json() == {"status": "ready", "database": "connected"}
        monkeypatch.setattr(Database, "check_connectivity", lambda _database: False)
        down = client.get("/health/ready")
        assert down.status_code == 503
        assert "password" not in down.text.lower()


def test_runtime_provider_endpoint_is_authenticated_and_reports_demo_readiness(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        assert client.get("/api/v1/runtime").status_code == 401
        token = login(client, "river@example.test", "demo-password-123")
        response = client.get("/api/v1/runtime", headers={"Authorization": f"Bearer {token}"})
        assert response.status_code == 200
        payload = response.json()
        assert {
            "execution_mode": "DEMO", "reasoning_provider": "demo",
            "reasoning_model": "deterministic-demo-v1", "embedding_provider": "fake",
            "embedding_model": "fake-hash-v1", "embedding_dimension": 384,
            "reasoning_configuration": "configured", "reasoning_connectivity": "not_applicable",
            "embedding_configuration": "configured", "embedding_connectivity": "not_applicable",
            "agent_execution_status": "available", "policy_index_status": "ready",
            "policy_index_ready": True, "live_ai": False,
        }.items() <= payload.items()
        assert payload["application_version"] == app.state.settings.APP_VERSION
        assert not any(secret in response.text for secret in ("test-auth-signing-key", "OPENAI_API_KEY", "GEMINI_API_KEY"))


def test_policy_search_and_live_mode_never_falls_back_to_fake(tmp_path: Path) -> None:
    demo_app = configured_app(tmp_path)
    live_settings = demo_app.state.settings.model_copy(update={"EXECUTION_MODE": "LIVE", "OPENAI_API_KEY": None})
    live_app = create_app(live_settings)
    assert type(demo_app.state.agent_provider).__name__ == "DemoProvider"
    assert type(live_app.state.agent_provider).__name__ == "OpenAIProvider"
    assert live_app.state.embedding_provider is None
    with TestClient(demo_app) as client:
        token = login(client, "river@example.test", "demo-password-123")
        response = client.post("/api/v1/policy/search", headers={"Authorization": f"Bearer {token}"},
                               json={"query": "refund eligibility captured payment balance", "category": "refund"})
        assert response.status_code == 200
        assert response.json()["retrieval_status"] == "matched"
    stale_app = create_app(demo_app.state.settings.model_copy(
        update={"POLICY_INDEX_DIRECTORY": str(tmp_path / "missing-index")}))
    with TestClient(stale_app) as client:
        token = login(client, "river@example.test", "demo-password-123")
        missing_index = client.post("/api/v1/policy/search", headers={"Authorization": f"Bearer {token}"},
                                    json={"query": "refund eligibility captured payment balance"})
        assert missing_index.json()["retrieval_status"] == "unavailable"
    with TestClient(live_app) as client:
        token = login(client, "river@example.test", "demo-password-123")
        headers = {"Authorization": f"Bearer {token}"}
        missing = client.post("/api/v1/policy/search", headers=headers,
                              json={"query": "refund eligibility captured payment balance"})
        assert missing.json()["retrieval_status"] == "unavailable"
        execution = client.post("/api/v1/executions", headers={**headers, "Idempotency-Key": "live-no-fake-001"},
                                json={"request": "Show my recent orders."})
        assert execution.status_code == 201
        assert execution.json()["status"] != "COMPLETED"


def test_policy_readiness_matches_runtime_and_validates_each_index_failure(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    index_root = Path(app.state.settings.POLICY_INDEX_DIRECTORY) / "fake-hash-v1"
    with TestClient(app) as client:
        token = login(client, "river@example.test", "demo-password-123")
        headers = {"Authorization": f"Bearer {token}"}

        def assert_status(expected: str) -> None:
            app.state.policy_index_availability.invalidate()
            runtime = client.get("/api/v1/runtime", headers=headers)
            readiness = client.get("/api/v1/policy/readiness", headers=headers)
            assert runtime.status_code == readiness.status_code == 200
            assert runtime.json()["policy_index_status"] == expected
            assert readiness.json()["index_status"] == expected
            assert runtime.json()["policy_index_ready"] is (expected == "ready")
            assert readiness.json()["index_ready"] is (expected == "ready")
            assert readiness.json()["retrieval_mode"] == "demo"
            assert readiness.json()["status"] == ("ready" if expected == "ready" else "unavailable")

        assert_status("ready")
        generation = index_root / f"generation-{(index_root / 'CURRENT').read_text(encoding='ascii').strip()}"
        vectors = generation / "vectors.faiss"
        original_vectors = vectors.read_bytes()
        vectors.write_bytes(b"corrupt synthetic FAISS data")
        assert_status("corrupt")
        vectors.write_bytes(original_vectors)

        with app.state.database.session() as session:
            chunk = session.scalar(select(PolicyChunk).limit(1))
            assert chunk is not None
            chunk.text += " synthetic stale-index regression"
            session.commit()
        assert_status("stale")

        with app.state.database.session() as session:
            PolicyVectorIndex(app.state.settings.POLICY_INDEX_DIRECTORY, FakeEmbeddingProvider()).rebuild(session)
        app.state.policy_index_availability.invalidate()
        generation = index_root / f"generation-{(index_root / 'CURRENT').read_text(encoding='ascii').strip()}"
        manifest_path = generation / "manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest["provider"] = "gemini"
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        assert_status("incompatible")

        with app.state.database.session() as session:
            PolicyVectorIndex(app.state.settings.POLICY_INDEX_DIRECTORY, FakeEmbeddingProvider()).rebuild(session)
        app.state.policy_index_availability.invalidate()
        generation = index_root / f"generation-{(index_root / 'CURRENT').read_text(encoding='ascii').strip()}"
        manifest_path = generation / "manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest["dimension"] = 1
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        assert_status("incompatible")

        with app.state.database.session() as session:
            PolicyVectorIndex(app.state.settings.POLICY_INDEX_DIRECTORY, FakeEmbeddingProvider()).rebuild(session)
        app.state.policy_index_availability.invalidate()
        generation = index_root / f"generation-{(index_root / 'CURRENT').read_text(encoding='ascii').strip()}"
        (generation / "manifest.json").unlink()
        assert_status("corrupt")

        with app.state.database.session() as session:
            PolicyVectorIndex(app.state.settings.POLICY_INDEX_DIRECTORY, FakeEmbeddingProvider()).rebuild(session)
        (index_root / "CURRENT").unlink()
        assert_status("missing")


def test_runtime_validation_is_cached_and_does_not_call_provider(tmp_path: Path, monkeypatch) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        token = login(client, "river@example.test", "demo-password-123")
        headers = {"Authorization": f"Bearer {token}"}
        calls = 0
        original_load = PolicyVectorIndex._load

        def counted_load(index, session):
            nonlocal calls
            calls += 1
            return original_load(index, session)

        def forbidden(*_args, **_kwargs):
            raise AssertionError("Runtime/readiness must not call an AI provider.")

        monkeypatch.setattr(PolicyVectorIndex, "_load", counted_load)
        monkeypatch.setattr(app.state.agent_provider, "decide", forbidden)
        monkeypatch.setattr(app.state.embedding_provider, "embed", forbidden)
        monkeypatch.setattr(app.state.embedding_provider, "embed_queries", forbidden)
        assert client.get("/health", headers=headers).status_code == 200
        assert client.get("/health/ready", headers=headers).status_code == 200
        assert client.get("/api/v1/runtime", headers=headers).status_code == 200
        assert client.get("/api/v1/runtime", headers=headers).status_code == 200
        assert client.get("/api/v1/policy/readiness", headers=headers).status_code == 200
        assert calls == 1


def test_empty_policy_corpus_is_not_reported_as_retrieval_ready(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with app.state.database.session() as session, session.begin():
        for document in session.scalars(select(PolicyDocument)).all():
            document.active = False
    with app.state.database.session() as session:
        assert PolicyVectorIndex(app.state.settings.POLICY_INDEX_DIRECTORY, FakeEmbeddingProvider()).rebuild(session) == 0
    app.state.policy_index_availability.invalidate()
    with TestClient(app) as client:
        token = login(client, "river@example.test", "demo-password-123")
        headers = {"Authorization": f"Bearer {token}"}
        runtime = client.get("/api/v1/runtime", headers=headers).json()
        readiness = client.get("/api/v1/policy/readiness", headers=headers).json()
    assert runtime["policy_index_status"] == readiness["index_status"] == "empty"
    assert runtime["policy_index_ready"] is readiness["index_ready"] is False
    assert readiness["status"] == "unavailable"


def test_live_runtime_reports_provider_configuration_without_connectivity_claims(tmp_path: Path, monkeypatch) -> None:
    demo_app = configured_app(tmp_path)
    database_url = demo_app.state.settings.DATABASE_URL
    common = {
        "_env_file": None,
        "APP_ENV": "test",
        "DATABASE_URL": database_url,
        "AUTH_SIGNING_KEY": "test-auth-signing-key-0123456789-abcdefgh",
        "EXECUTION_MODE": "LIVE",
        "POLICY_INDEX_DIRECTORY": str(tmp_path / "missing-live-index"),
        "OPENAI_API_KEY": "synthetic-openai-key",
        "GEMINI_API_KEY": "synthetic-gemini-key",
    }
    configurations = (
        ("gemini", "openai", "gemini-4-hydrogen", "text-embedding-3-small", 1536),
        ("openai", "gemini", "gpt-5-mini", "gemini-embedding-001", 768),
    )
    for reasoning_provider, embedding_provider, reasoning_model, embedding_model, dimension in configurations:
        settings = Settings(
            **common,
            AI_PROVIDER=reasoning_provider,
            EMBEDDING_PROVIDER=embedding_provider,
        )
        app = create_app(settings)
        def forbidden(*_args, **_kwargs):
            raise AssertionError("Health and runtime status checks must not call live providers.")

        monkeypatch.setattr(app.state.agent_provider, "decide", forbidden)
        monkeypatch.setattr(app.state.embedding_provider, "embed", forbidden)
        if hasattr(app.state.embedding_provider, "embed_queries"):
            monkeypatch.setattr(app.state.embedding_provider, "embed_queries", forbidden)
        with TestClient(app) as client:
            token = login(client, "river@example.test", "demo-password-123")
            headers = {"Authorization": f"Bearer {token}"}
            assert client.get("/health").status_code == 200
            assert client.get("/health/ready").status_code == 200
            response = client.get("/api/v1/runtime", headers=headers)
            assert client.get("/api/v1/policy/readiness", headers=headers).status_code == 200
        assert response.status_code == 200, response.text
        payload = response.json()
        assert payload["execution_mode"] == "LIVE"
        assert payload["reasoning_provider"] == reasoning_provider
        assert payload["reasoning_model"] == reasoning_model
        assert payload["embedding_provider"] == embedding_provider
        assert payload["embedding_model"] == embedding_model
        assert payload["embedding_dimension"] == dimension
        assert payload["reasoning_configuration"] == payload["embedding_configuration"] == "configured"
        assert payload["reasoning_connectivity"] == payload["embedding_connectivity"] == "unknown"
        assert payload["agent_execution_status"] == "configured_unverified"
        assert payload["policy_index_status"] == "missing"
        assert payload["policy_index_ready"] is False
        assert payload["live_ai"] is True
        assert "synthetic-" not in response.text


def test_live_runtime_reports_missing_openai_credentials_without_fallback(tmp_path: Path) -> None:
    demo_app = configured_app(tmp_path)
    settings = Settings(
        _env_file=None,
        APP_ENV="test",
        DATABASE_URL=demo_app.state.settings.DATABASE_URL,
        AUTH_SIGNING_KEY="test-auth-signing-key-0123456789-abcdefgh",
        EXECUTION_MODE="LIVE",
        AI_PROVIDER="openai",
        EMBEDDING_PROVIDER="openai",
        OPENAI_API_KEY=None,
        POLICY_INDEX_DIRECTORY=str(tmp_path / "missing-index"),
    )
    app = create_app(settings)
    with TestClient(app) as client:
        token = login(client, "river@example.test", "demo-password-123")
        response = client.get("/api/v1/runtime", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 200
    payload = response.json()
    assert payload["reasoning_provider"] == payload["embedding_provider"] == "openai"
    assert payload["reasoning_configuration"] == payload["embedding_configuration"] == "missing"
    assert payload["reasoning_connectivity"] == payload["embedding_connectivity"] == "unknown"
    assert payload["agent_execution_status"] == "unavailable"
    assert payload["policy_index_status"] == "unconfigured"


def test_runtime_is_available_to_all_authenticated_roles_without_secrets(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    credentials = (
        ("river@example.test", "demo-password-123"),
        ("approver@example.test", "approve-password-123"),
        ("admin@example.test", "admin-password-123"),
    )
    with TestClient(app) as client:
        for email, password in credentials:
            token = login(client, email, password)
            response = client.get("/api/v1/runtime", headers={"Authorization": f"Bearer {token}"})
            assert response.status_code == 200
            assert "AUTH_SIGNING_KEY" not in response.text
            assert "DATABASE_URL" not in response.text
            assert "API_KEY" not in response.text


def test_dashboard_summary_is_empty_for_empty_database(tmp_path: Path) -> None:
    url = f"sqlite:///{(tmp_path / 'empty.db').as_posix()}"
    migrate(url)
    database = Database(url)
    with database.session() as session, session.begin():
        session.add(AppUser(email="empty-admin@example.test", password_hash=hash_password("empty-admin-password"),
                            role="ADMIN"))
    app = create_app(Settings(
        _env_file=None,
        APP_ENV="test",
        DATABASE_URL=url,
        AUTH_SIGNING_KEY="test-auth-signing-key-0123456789-abcdefgh",
        EXECUTION_MODE="DEMO",
        POLICY_INDEX_DIRECTORY=str(tmp_path / "index"),
    ))
    with TestClient(app) as client:
        token = login(client, "empty-admin@example.test", "empty-admin-password")
        response = client.get("/api/v1/dashboard/summary", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 200
    assert response.json() == {
        "executions": 0, "pending_approvals": 0, "orders": 0, "payments": 0, "refunds": 0,
    }


def test_dashboard_summary_enforces_customer_and_approver_scope(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with app.state.database.session() as session, session.begin():
        for customer_id, status in ((DEMO_CUSTOMER_IDS[0], "PAUSED_FOR_APPROVAL"),
                                    (DEMO_CUSTOMER_IDS[1], "COMPLETED")):
            session.add(AgentExecution(
                customer_id=customer_id,
                status=status,
                original_request="Synthetic dashboard scope verification",
                checkpoint_json="{}",
            ))

    def expected_for(customer_id):
        with app.state.database.session() as session:
            return {
                "executions": session.scalar(select(func.count(AgentExecution.id)).where(
                    AgentExecution.customer_id == customer_id)) or 0,
                "pending_approvals": session.scalar(select(func.count(AgentExecution.id)).where(
                    AgentExecution.customer_id == customer_id,
                    AgentExecution.status == "PAUSED_FOR_APPROVAL")) or 0,
                "orders": session.scalar(select(func.count(Order.id)).where(Order.customer_id == customer_id)) or 0,
                "payments": session.scalar(select(func.count(Payment.id)).join(Order).where(
                    Order.customer_id == customer_id)) or 0,
                "refunds": session.scalar(select(func.count(Refund.id)).join(Payment).join(Order).where(
                    Order.customer_id == customer_id)) or 0,
            }

    customer_expected = expected_for(DEMO_CUSTOMER_IDS[0])
    other_expected = expected_for(DEMO_CUSTOMER_IDS[1])
    with TestClient(app) as client:
        summaries = {}
        for email, password in (
            ("river@example.test", "demo-password-123"),
            ("approver@example.test", "approve-password-123"),
            ("admin@example.test", "admin-password-123"),
        ):
            token = login(client, email, password)
            response = client.get("/api/v1/dashboard/summary", headers={"Authorization": f"Bearer {token}"})
            assert response.status_code == 200
            summaries[email] = response.json()
    assert summaries["river@example.test"] == customer_expected
    assert summaries["approver@example.test"] == customer_expected
    assert summaries["admin@example.test"] == {
        key: customer_expected[key] + other_expected[key]
        for key in customer_expected
    }


def test_streamlit_login_shell_runs_without_api_access(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("API_BASE_URL", "http://127.0.0.1:1")
    result = AppTest.from_file(str(ROOT / "app.py")).run(timeout=20)
    assert not result.exception
    assert result.title[0].value == "X-Factor Resolution Center"
    assert result.text_input[0].label == "Email"


def test_overview_labels_live_mode_without_claiming_connectivity(monkeypatch) -> None:
    import frontend.api

    def fake_request(path, **_kwargs):
        if path == "/api/v1/runtime":
            return {"execution_mode": "LIVE", "reasoning_provider": "gemini",
                    "reasoning_model": "gemini-4-hydrogen", "embedding_provider": "gemini",
                    "embedding_model": "gemini-embedding-001", "policy_index_ready": True, "live_ai": True,
                    "policy_index_status": "ready", "reasoning_connectivity": "unknown",
                    "embedding_configuration": "configured", "agent_execution_status": "configured_unverified"}
        return {"executions": 1, "pending_approvals": 0, "orders": 1, "payments": 1, "refunds": 0}

    monkeypatch.setattr(frontend.api, "request", fake_request)
    result = AppTest.from_file(str(ROOT / "frontend" / "pages" / "overview.py"))
    result.session_state["access_token"] = "synthetic-test-token"
    result.run(timeout=20)
    assert not result.exception
    assert any("LIVE MODE · GOOGLE GEMINI" in item.value for item in result.info)


def test_latest_migration_upgrade_downgrade_upgrade_isolated(tmp_path: Path) -> None:
    url = f"sqlite:///{(tmp_path / 'migration.db').as_posix()}"
    migrate(url)
    config = Config(str(ROOT / "alembic.ini"))
    config.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
    command.downgrade(config, "bdd2321ba377")
    command.upgrade(config, "head")
    database = Database(url)
    try:
        with database.session() as session:
            assert session.scalar(select(AppUser.id)) is None
    finally:
        database.dispose()
