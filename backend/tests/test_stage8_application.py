from pathlib import Path
from datetime import UTC, datetime, timedelta
import json
from uuid import UUID, uuid4

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
import jwt
from sqlalchemy import select
from streamlit.testing.v1 import AppTest

from backend.app.auth.security import hash_password
from backend.app.core.config import Settings
from backend.app.db.base import utc_now
from backend.app.db.session import Database
from backend.app.main import create_app
from backend.app.models import AgentExecution, AppUser, ApprovalRequestRecord, Customer, Order, Payment, Replacement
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
    settings = Settings(_env_file=None, DATABASE_URL=url, AUTH_SIGNING_KEY="test-auth-signing-key-0123456789-abcdefgh",
                        EXECUTION_MODE="DEMO", POLICY_INDEX_DIRECTORY=str(index_root))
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


def test_approval_replacement_resume_and_independent_verification(tmp_path: Path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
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
    import backend.app.api.routes.health as health
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        ready = client.get("/health/ready")
        assert ready.status_code == 200
        assert ready.json() == {"status": "ready", "database": "connected"}
        monkeypatch.setattr(health, "check_database_connectivity", lambda _engine: False)
        down = client.get("/health/ready")
        assert down.status_code == 503
        assert "password" not in down.text.lower()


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


def test_streamlit_login_shell_runs_without_api_access(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("API_BASE_URL", "http://127.0.0.1:1")
    result = AppTest.from_file(str(ROOT / "app.py")).run(timeout=20)
    assert not result.exception
    assert result.title[0].value == "X-Factor Resolution Center"
    assert result.text_input[0].label == "Email"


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
