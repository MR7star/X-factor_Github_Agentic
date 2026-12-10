from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
import logging
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from backend.app.api.routes.health import router as health_router
from backend.app.api.routes.auth import router as auth_router
from backend.app.api.routes.executions import router as executions_router
from backend.app.api.routes.approvals import router as approvals_router
from backend.app.api.routes.resources import router as resources_router
from backend.app.api.routes.policy import router as policy_router
from backend.app.api.routes.audit import router as audit_router
from backend.app.api.routes.dashboard import router as dashboard_router
from backend.app.agent.demo_provider import DemoProvider
from backend.app.agent.openai_provider import OpenAIProvider
from backend.app.core.config import Settings, get_settings
from backend.app.core.logging import setup_logging
from backend.app.db.session import Database
from backend.app.exceptions.base import AppException
from backend.app.policy.embeddings import FakeEmbeddingProvider, OpenAIEmbeddingProvider

logger = logging.getLogger(__name__)


def create_app(settings: Settings | None = None) -> FastAPI:
    """Application factory creating an independent FastAPI instance."""
    resolved_settings = settings or get_settings()
    setup_logging(resolved_settings.LOG_LEVEL)
    database = Database(resolved_settings.DATABASE_URL)

    @asynccontextmanager
    async def lifespan(_application: FastAPI) -> AsyncIterator[None]:
        try:
            yield
        finally:
            database.dispose()

    application = FastAPI(
        title=resolved_settings.APP_NAME,
        version=resolved_settings.APP_VERSION,
        debug=resolved_settings.DEBUG,
        lifespan=lifespan,
    )
    application.state.settings = resolved_settings
    application.state.database = database
    if resolved_settings.EXECUTION_MODE == "DEMO":
        application.state.agent_provider = DemoProvider()
        application.state.embedding_provider = FakeEmbeddingProvider()
    else:
        application.state.agent_provider = OpenAIProvider(resolved_settings)
        key = resolved_settings.OPENAI_API_KEY.get_secret_value().strip() if resolved_settings.OPENAI_API_KEY else ""
        application.state.embedding_provider = (
            OpenAIEmbeddingProvider(key, resolved_settings.OPENAI_EMBEDDING_MODEL) if key else None
        )

    @application.exception_handler(AppException)
    async def app_exception_handler(
        request: Request, exc: AppException
    ) -> JSONResponse:
        logger.error(
            "Application error [%s] on %s %s: %s",
            exc.error_code,
            request.method,
            request.url.path,
            exc.message,
        )
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "error": {
                    "code": exc.error_code,
                    "message": exc.message,
                    "details": exc.details,
                }
            },
        )

    application.include_router(health_router)
    application.include_router(auth_router)
    application.include_router(executions_router)
    application.include_router(approvals_router)
    application.include_router(resources_router)
    application.include_router(policy_router)
    application.include_router(audit_router)
    application.include_router(dashboard_router)
    logger.info(
        "Initialized %s v%s (env=%s)",
        resolved_settings.APP_NAME,
        resolved_settings.APP_VERSION,
        resolved_settings.APP_ENV,
    )
    return application


app = create_app()
