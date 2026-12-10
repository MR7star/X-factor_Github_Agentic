"""Measure bounded local, in-process API smoke latency on an isolated demo database."""

from __future__ import annotations

from pathlib import Path
import logging
from statistics import median
from tempfile import TemporaryDirectory
from time import perf_counter

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

logging.disable(logging.INFO)

from backend.app.auth.security import hash_password
from backend.app.core.config import Settings
from backend.app.db.session import Database
from backend.app.main import create_app
from backend.app.models import AppUser
from backend.app.policy.embeddings import FakeEmbeddingProvider
from backend.app.policy.index import PolicyVectorIndex
from backend.app.policy.ingestion import ingest_directory
from backend.seed_demo import DEMO_CUSTOMER_IDS, seed_demo


def _migrate(url: str) -> None:
    root = Path(__file__).resolve().parents[1]
    config = Config(str(root / "alembic.ini"))
    config.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
    command.upgrade(config, "head")


def _measure(action, repeats: int = 7) -> tuple[float, float]:
    samples = []
    for _ in range(repeats):
        started = perf_counter()
        action()
        samples.append((perf_counter() - started) * 1000)
    return median(samples), max(samples)


def main() -> None:
    root = Path(__file__).resolve().parents[1]
    with TemporaryDirectory(prefix="xfactor-performance-") as temporary:
        work = Path(temporary)
        url = f"sqlite:///{(work / 'smoke.db').as_posix()}"
        index_dir = work / "policy-index"
        _migrate(url)
        database = Database(url)
        try:
            with database.session() as session:
                seed_demo(session)
            provider = FakeEmbeddingProvider()
            with database.session() as session, session.begin():
                ingest_directory(session, root / "backend" / "policies", provider)
            with database.session() as session:
                PolicyVectorIndex(index_dir, provider).rebuild(session)
            with database.session() as session, session.begin():
                session.add(AppUser(
                    email="perf@example.test", password_hash=hash_password("performance-demo-pass"),
                    role="CUSTOMER", customer_id=DEMO_CUSTOMER_IDS[0],
                ))
            settings = Settings(
                _env_file=None, APP_ENV="test", EXECUTION_MODE="DEMO", DATABASE_URL=url,
                AUTH_SIGNING_KEY="test-auth-signing-key-0123456789-abcdefgh",
                POLICY_INDEX_DIRECTORY=str(index_dir),
            )
            app = create_app(settings)
            with TestClient(app) as client:
                login_payload = {"email": "perf@example.test", "password": "performance-demo-pass"}
                first_login = client.post("/api/v1/auth/login", json=login_payload)
                first_login.raise_for_status()
                token = first_login.json()["access_token"]
                headers = {"Authorization": f"Bearer {token}"}
                request_count = 0
                last_execution_id = None

                def execution_request():
                    nonlocal request_count, last_execution_id
                    request_count += 1
                    response = client.post("/api/v1/executions", headers={
                        **headers, "Idempotency-Key": f"perf-read-{request_count:04d}",
                    }, json={"request": "Show my recent orders."})
                    response.raise_for_status()
                    last_execution_id = response.json()["execution_id"]

                actions = {
                    "health": lambda: client.get("/health").raise_for_status(),
                    "authentication": lambda: client.post("/api/v1/auth/login", json=login_payload).raise_for_status(),
                    "enterprise_orders": lambda: client.get("/api/v1/resources/orders", headers=headers).raise_for_status(),
                    "fake_faiss_policy_search": lambda: client.post(
                        "/api/v1/policy/search", headers=headers,
                        json={"query": "refund eligibility captured payment balance", "category": "refund"},
                    ).raise_for_status(),
                    "deterministic_agent_execution": execution_request,
                }
                results = {name: _measure(action) for name, action in actions.items()}
                assert last_execution_id is not None
                history = lambda: client.get(f"/api/v1/executions/{last_execution_id}", headers=headers).raise_for_status()
                audit = lambda: client.get(f"/api/v1/audit/executions/{last_execution_id}", headers=headers).raise_for_status()
                results["execution_history"] = _measure(history)
                results["audit_timeline"] = _measure(audit)
                for name, (p50, p95) in results.items():
                    print(f"{name}: p50={p50:.2f} ms, max={p95:.2f} ms (7 in-process samples)")
                print("environment: Python 3.12, Windows local host, temporary SQLite, fake embeddings, deterministic DemoProvider")
        finally:
            database.dispose()


if __name__ == "__main__":
    main()
