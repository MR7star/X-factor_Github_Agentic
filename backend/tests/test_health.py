from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.app.core.config import Settings
from backend.app.main import create_app


def test_health_returns_200() -> None:
    app = create_app()
    client = TestClient(app)
    response = client.get("/health")
    assert response.status_code == 200


def test_health_response_contains_expected_fields() -> None:
    app = create_app()
    client = TestClient(app)
    payload = client.get("/health").json()
    assert set(payload.keys()) == {"status", "application", "version"}
    assert payload["status"] == "healthy"


def test_health_application_name_configured() -> None:
    custom_settings = Settings(APP_NAME="X-Factor-Test")
    app = create_app(settings=custom_settings)
    client = TestClient(app)
    payload = client.get("/health").json()
    assert payload["application"] == "X-Factor-Test"


def test_health_application_version_configured() -> None:
    custom_settings = Settings(APP_VERSION="2.5.0")
    app = create_app(settings=custom_settings)
    client = TestClient(app)
    payload = client.get("/health").json()
    assert payload["version"] == "2.5.0"


def test_liveness_does_not_initialize_database_or_call_external_providers() -> None:
    application = create_app(Settings(_env_file=None, DATABASE_URL=None, EXECUTION_MODE="DEMO"))
    with TestClient(application) as client:
        response = client.get("/health")
    assert response.status_code == 200
    assert application.state.database._resources is None
    assert response.json() == {
        "status": "healthy", "application": "X-Factor", "version": application.state.settings.APP_VERSION,
    }


def test_create_app_returns_independent_instances() -> None:
    app_one = create_app(settings=Settings(APP_NAME="App-One", APP_VERSION="1.0.1"))
    app_two = create_app(settings=Settings(APP_NAME="App-Two", APP_VERSION="2.0.2"))

    assert isinstance(app_one, FastAPI)
    assert isinstance(app_two, FastAPI)
    assert app_one is not app_two

    client_one = TestClient(app_one)
    client_two = TestClient(app_two)

    assert client_one.get("/health").json() == {
        "status": "healthy",
        "application": "App-One",
        "version": "1.0.1",
    }
    assert client_two.get("/health").json() == {
        "status": "healthy",
        "application": "App-Two",
        "version": "2.0.2",
    }
