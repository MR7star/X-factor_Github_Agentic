from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import func, select

from backend.app.auth.security import hash_password, verify_password
from backend.app.core.config import Settings
from backend.app.db.session import Database
from backend.app.main import create_app
from backend.app.models import AppUser, Customer
from backend.seed_demo import seed_demo


@pytest.fixture
def application(tmp_path: Path):
    url = f"sqlite:///{(tmp_path / 'signup.db').as_posix()}"
    config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    config.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
    command.upgrade(config, "head")
    db = Database(url)
    with db.session() as session:
        seed_demo(session)
    with db.session() as session, session.begin():
        session.add(AppUser(email="existing-admin@example.test", role="ADMIN", password_hash=hash_password("example-password-123")))
    db.dispose()
    return create_app(Settings(_env_file=None, APP_ENV="test", DATABASE_URL=url,
                               AUTH_SIGNING_KEY="test-auth-signing-key-0123456789-abcdefgh",
                               EXECUTION_MODE="DEMO", POLICY_INDEX_DIRECTORY=str(tmp_path / "index"),
                               OPENAI_API_KEY=None, GEMINI_API_KEY=None))


def details(email="new-customer@example.test"):
    return {"name": "  New Customer  ", "email": email, "password": "example-password-123"}


def test_signup_creates_only_new_customer_and_can_sign_in(application):
    with TestClient(application) as client:
        response = client.post("/api/v1/auth/signup", json=details(" NEW-CUSTOMER@example.test "))
        assert response.status_code == 201
        account = response.json()
        assert account["role"] == "CUSTOMER"
        assert account["email"] == "new-customer@example.test"
        assert "password_hash" not in account
        login = client.post("/api/v1/auth/login", json={"email": account["email"], "password": details()["password"]})
        assert login.status_code == 200
        headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
        assert client.get("/api/v1/auth/me", headers=headers).json() == account
        profile = client.get("/api/v1/resources/me", headers=headers).json()
        assert profile["name"] == "New Customer"
        assert client.get("/api/v1/resources/orders", headers=headers).json() == []
        assert client.get("/api/v1/executions", headers=headers).json()["total"] == 0
        assert client.get("/api/v1/resources/products", headers=headers).status_code == 403
        assert client.get("/api/v1/approvals", headers=headers).status_code == 403
        with application.state.database.session() as session:
            user = session.scalar(select(AppUser).where(AppUser.email == account["email"]))
            assert user.password_hash != details()["password"]
            assert verify_password(details()["password"], user.password_hash)
            assert user.scopes == []


def test_existing_records_and_injected_role_are_rejected(application):
    with TestClient(application) as client:
        assert client.post("/api/v1/auth/signup", json=details("river@example.test")).status_code == 409
        assert client.post("/api/v1/auth/signup", json=details("EXISTING-ADMIN@example.test")).status_code == 409
        assert client.post("/api/v1/auth/signup", json={**details(), "role": "ADMIN", "customer_id": "any"}).status_code == 422
        invalid = client.post("/api/v1/auth/signup", json={**details(), "password": "private"})
        assert invalid.status_code == 422
        assert "private" not in invalid.text
        assert client.post("/api/v1/auth/signup", json={**details(), "name": "  "}).status_code == 422
        with application.state.database.session() as session:
            assert session.scalar(select(func.count()).select_from(Customer)) == 2
            assert session.scalar(select(func.count()).select_from(AppUser)) == 1


def test_duplicate_concurrent_signups_create_one_linked_account(application):
    barrier = Barrier(2)
    with TestClient(application) as client:
        def register():
            barrier.wait()
            return client.post("/api/v1/auth/signup", json=details()).status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            statuses = list(pool.map(lambda _: register(), range(2)))
        assert sorted(statuses) == [201, 409]
        with application.state.database.session() as session:
            assert session.scalar(select(func.count()).select_from(Customer)) == 3
            assert session.scalar(select(func.count()).select_from(AppUser)) == 2


def test_signup_throttle_counts_successes_and_conflicts(application):
    application.state.signup_rate_limiter.max_failures = 2
    with TestClient(application) as client:
        assert client.post("/api/v1/auth/signup", json=details()).status_code == 201
        assert client.post("/api/v1/auth/signup", json=details()).status_code == 409
        limited = client.post("/api/v1/auth/signup", json=details("different@example.test"))
        assert limited.status_code == 429 and int(limited.headers["retry-after"]) > 0


def test_signup_disabled_in_live_unless_explicitly_enabled(application):
    application.state.settings.EXECUTION_MODE = "LIVE"
    with TestClient(application) as client:
        assert client.post("/api/v1/auth/signup", json=details()).status_code == 403
        application.state.settings.CUSTOMER_SIGNUP_MODE = "ENABLED"
        assert client.post("/api/v1/auth/signup", json=details()).status_code == 201
        application.state.settings.CUSTOMER_SIGNUP_MODE = "DISABLED"
        assert client.post("/api/v1/auth/signup", json=details("other@example.test")).status_code == 403
