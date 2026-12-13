from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi.testclient import TestClient
from backend.app.auth.security import hash_password
from backend.app.api.routes import dashboard as dashboard_routes
from backend.app.models import AgentExecution, AppUser, Customer, VerificationRecord
from backend.tests.test_stage8_application import DEMO_CUSTOMER_IDS, configured_app, login


def _analytics_fixture(app) -> tuple[datetime, list]:
    now = datetime.now(UTC).replace(microsecond=0)
    with app.state.database.session() as session, session.begin():
        customer_a = session.get(Customer, DEMO_CUSTOMER_IDS[0])
        customer_b = session.get(Customer, DEMO_CUSTOMER_IDS[1])
        user_b = AppUser(
            email="analytics-customer-b@example.test",
            password_hash=hash_password("analytics-customer-password"),
            role="CUSTOMER",
            customer_id=customer_b.id,
        )
        empty_approver = AppUser(
            email="analytics-empty-approver@example.test",
            password_hash=hash_password("analytics-approver-password"),
            role="APPROVER",
        )
        session.add_all([user_b, empty_approver])
        rows = []
        for customer, status, age in (
            (customer_a, "COMPLETED", 1),
            (customer_a, "FAILED", 6),
            (customer_a, "CANCELLED", 100),
            (customer_b, "COMPLETED", 2),
            (customer_b, "PAUSED_FOR_APPROVAL", 15),
        ):
            row = AgentExecution(
                customer_id=customer.id,
                status=status,
                original_request="must not be exposed: synthetic private request",
                checkpoint_json="{\"private\":\"state\"}",
                created_at=now - timedelta(days=age),
                updated_at=now - timedelta(days=age),
            )
            session.add(row)
            rows.append(row)
        session.flush()
        for row, status, age, attempt in (
            (rows[0], "VERIFIED", 1, 1),
            (rows[0], "INCONCLUSIVE", 1, 2),
            (rows[3], "FAILED", 2, 1),
            (rows[4], "VERIFIED", 15, 1),
        ):
            session.add(
                VerificationRecord(
                    execution_id=row.id,
                    customer_id=row.customer_id,
                    verification_type="READ_ONLY",
                    status=status,
                    attempt_number=attempt,
                    verified_at=now - timedelta(days=age),
                )
            )
    return now, rows


def _request(client: TestClient, email: str, password: str, range_days: int = 7):
    token = login(client, email, password)
    return client.get(
        f"/api/v1/dashboard/analytics?range_days={range_days}",
        headers={"Authorization": f"Bearer {token}"},
    )


def _counts(payload: dict, key: str = "status_distribution") -> dict[str, int]:
    return {item["status"]: item["count"] for item in payload[key]}


def test_analytics_applies_customer_approver_and_admin_scope(tmp_path) -> None:
    app = configured_app(tmp_path)
    _analytics_fixture(app)
    with TestClient(app) as client:
        customer_a = _request(client, "river@example.test", "demo-password-123").json()
        customer_b = _request(
            client, "analytics-customer-b@example.test", "analytics-customer-password"
        ).json()
        approver = _request(client, "approver@example.test", "approve-password-123").json()
        admin = _request(client, "admin@example.test", "admin-password-123").json()

    assert customer_a["total_executions"] == 2
    assert _counts(customer_a) == {
        "RUNNING": 0,
        "PAUSED_FOR_APPROVAL": 0,
        "COMPLETED": 1,
        "FAILED": 1,
        "NEEDS_CLARIFICATION": 0,
        "REQUIRES_APPROVAL": 0,
        "UNRESOLVED": 0,
        "LIMIT_REACHED": 0,
        "ESCALATED": 0,
        "CANCELLED": 0,
    }
    assert customer_b["total_executions"] == 1
    assert _counts(customer_b)["COMPLETED"] == 1
    assert approver["total_executions"] == 2
    assert admin["total_executions"] == 3
    assert customer_a["verification_attempts"] == 2
    assert _counts(customer_a, "verification_outcomes") == {
        "VERIFIED": 1,
        "FAILED": 0,
        "INCONCLUSIVE": 1,
        "NOT_APPLICABLE": 0,
    }
    assert admin["verification_attempts"] == 3


def test_analytics_date_buckets_are_utc_ordered_and_empty_scope_is_zero(tmp_path) -> None:
    app = configured_app(tmp_path)
    now, _ = _analytics_fixture(app)
    with TestClient(app) as client:
        token = login(client, "analytics-empty-approver@example.test", "analytics-approver-password")
        empty = client.get(
            "/api/v1/dashboard/analytics?range_days=7",
            headers={"Authorization": f"Bearer {token}"},
        )
        admin = _request(client, "admin@example.test", "admin-password-123", 7)
        thirty = _request(client, "admin@example.test", "admin-password-123", 30)

    assert empty.status_code == 200
    empty_payload = empty.json()
    assert empty_payload["total_executions"] == 0
    assert len(empty_payload["activity"]) == 7
    assert sum(bucket["created_count"] for bucket in empty_payload["activity"]) == 0
    assert len(empty_payload["status_distribution"]) == 10
    buckets = admin.json()["activity"]
    assert len(buckets) == 7
    assert [bucket["date"] for bucket in buckets] == sorted(bucket["date"] for bucket in buckets)
    assert sum(bucket["created_count"] for bucket in buckets) == admin.json()["total_executions"] == 3
    assert admin.json()["range_days"] == 7
    assert admin.json()["timezone"] == "UTC"
    assert datetime.fromisoformat(admin.json()["start_at"]).date() == now.date() - timedelta(days=6)
    assert datetime.fromisoformat(admin.json()["start_at"]).utcoffset() == timedelta(0)
    assert thirty.status_code == 200
    assert thirty.json()["total_executions"] == 4


def test_analytics_uses_half_open_utc_boundaries_independent_of_host_clock(tmp_path, monkeypatch) -> None:
    app = configured_app(tmp_path)
    fixed_now = datetime(2026, 11, 17, 3, 0, tzinfo=UTC)

    class FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz=None):
            return fixed_now if tz is not None else fixed_now.replace(tzinfo=None)

    monkeypatch.setattr(dashboard_routes, "datetime", FrozenDateTime)
    first_day = fixed_now.date() - timedelta(days=6)
    start = datetime.combine(first_day, datetime.min.time(), tzinfo=UTC)
    with app.state.database.session() as session, session.begin():
        customer = session.get(Customer, DEMO_CUSTOMER_IDS[0])
        for index, created_at in enumerate(
            (start - timedelta(microseconds=1), start, fixed_now, fixed_now + timedelta(seconds=1))
        ):
            session.add(
                AgentExecution(
                    customer_id=customer.id,
                    status="COMPLETED",
                    original_request=f"utc boundary fixture {index}",
                    checkpoint_json="{}",
                    created_at=created_at,
                    updated_at=created_at,
                )
            )
    with TestClient(app) as client:
        payload = _request(client, "admin@example.test", "admin-password-123", 7).json()

    assert payload["total_executions"] == 1
    assert payload["activity"][0] == {"date": first_day.isoformat(), "created_count": 1}
    assert payload["activity"][-1]["created_count"] == 0
    assert datetime.fromisoformat(payload["end_at"]) == fixed_now


def test_analytics_bounds_recent_activity_and_omits_sensitive_state(tmp_path) -> None:
    app = configured_app(tmp_path)
    _analytics_fixture(app)
    with app.state.database.session() as session, session.begin():
        customer = session.get(Customer, DEMO_CUSTOMER_IDS[0])
        timestamp = datetime.now(UTC).replace(microsecond=0)
        expected_ids = [UUID(int=index + 1) for index in range(12)]
        for index, execution_id in enumerate(expected_ids):
            session.add(
                AgentExecution(
                    id=execution_id,
                    customer_id=customer.id,
                    status="RUNNING",
                    original_request=f"private {index}",
                    checkpoint_json="{\"secret\":true}",
                    created_at=timestamp,
                    updated_at=timestamp,
                )
            )
    with TestClient(app) as client:
        payload = _request(client, "river@example.test", "demo-password-123").json()

    assert len(payload["recent_executions"]) == 10
    assert [UUID(item["execution_id"]) for item in payload["recent_executions"]] == list(
        reversed(expected_ids[-10:])
    )
    assert "original_request" not in payload["recent_executions"][0]
    assert "checkpoint_json" not in payload["recent_executions"][0]
    assert "private" not in str(payload["recent_executions"])


def test_analytics_requires_authentication_and_supported_range(tmp_path) -> None:
    app = configured_app(tmp_path)
    with TestClient(app) as client:
        assert client.get("/api/v1/dashboard/analytics").status_code == 401
        token = login(client, "admin@example.test", "admin-password-123")
        assert client.get(
            "/api/v1/dashboard/analytics?range_days=14",
            headers={"Authorization": f"Bearer {token}"},
        ).status_code == 422
