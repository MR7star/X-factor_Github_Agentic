from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
import logging
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from backend.app.api.routes.health import router as health_router
from backend.app.core.config import Settings, get_settings
from backend.app.core.logging import setup_logging
from backend.app.db.session import Database
from backend.app.exceptions.base import AppException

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
    logger.info(
        "Initialized %s v%s (env=%s)",
        resolved_settings.APP_NAME,
        resolved_settings.APP_VERSION,
        resolved_settings.APP_ENV,
    )
    return application


app = create_app()
