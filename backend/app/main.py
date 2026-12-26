from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
import logging
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from backend.app.api.routes.health import router as health_router
from backend.app.api.routes.auth import router as auth_router
from backend.app.api.routes.executions import router as executions_router
from backend.app.api.routes.approvals import router as approvals_router
from backend.app.api.routes.resources import router as resources_router
from backend.app.api.routes.policy import router as policy_router
from backend.app.api.routes.audit import router as audit_router
from backend.app.api.routes.dashboard import router as dashboard_router
from backend.app.api.routes.runtime import router as runtime_router
from backend.app.core.config import Settings, get_settings
from backend.app.core.logging import setup_logging
from backend.app.db.session import Database
from backend.app.auth.rate_limit import LoginRateLimiter
from backend.app.exceptions.base import AppException
from backend.app.providers import build_agent_provider, build_embedding_provider
from backend.app.policy.availability import PolicyIndexAvailabilityCache

logger = logging.getLogger(__name__)


class RequestBodyLimitMiddleware:
    """Bound request bodies before route handlers or Pydantic parse them."""

    def __init__(self, app: ASGIApp, *, max_bytes: int) -> None:
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        body = bytearray()
        while True:
            message: Message = await receive()
            if message["type"] == "http.disconnect":
                return
            body.extend(message.get("body", b""))
            if len(body) > self.max_bytes:
                response = JSONResponse(status_code=413, content={"detail": "Request body is too large."})
                await response(scope, receive, send)
                return
            if not message.get("more_body", False):
                break
        raw_body = bytes(body)
        delivered = False

        async def replay_body() -> Message:
            nonlocal delivered
            if not delivered:
                delivered = True
                return {"type": "http.request", "body": raw_body, "more_body": False}
            return {"type": "http.disconnect"}

        await self.app(scope, replay_body, send)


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
            provider = getattr(_application.state, "agent_provider", None)
            close_async = getattr(provider, "aclose", None)
            if close_async is not None:
                await close_async()
            embedding_provider = getattr(_application.state, "embedding_provider", None)
            close = getattr(embedding_provider, "close", None)
            if close is not None:
                close()
            database.dispose()

    application = FastAPI(
        title=resolved_settings.APP_NAME,
        version=resolved_settings.APP_VERSION,
        debug=resolved_settings.DEBUG,
        lifespan=lifespan,
    )
    application.add_middleware(RequestBodyLimitMiddleware, max_bytes=resolved_settings.MAX_REQUEST_BODY_BYTES)
    application.state.settings = resolved_settings
    application.state.database = database
    application.state.agent_provider = build_agent_provider(resolved_settings)
    application.state.embedding_provider = build_embedding_provider(resolved_settings)
    application.state.policy_index_availability = PolicyIndexAvailabilityCache()
    application.state.signup_rate_limiter = LoginRateLimiter(max_failures=5, window_seconds=900)

    @application.exception_handler(RequestValidationError)
    async def validation_error_handler(request: Request, exc: RequestValidationError):
        if request.url.path in {"/api/v1/auth/login", "/api/v1/auth/signup"}:
            # Pydantic's default input field can contain the submitted password.
            return JSONResponse(status_code=422, content={"detail": [
                {"loc": list(error["loc"]), "msg": error["msg"], "type": error["type"]}
                for error in exc.errors()
            ]})
        return await request_validation_exception_handler(request, exc)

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
    application.include_router(runtime_router)
    logger.info(
        "Initialized %s v%s (env=%s)",
        resolved_settings.APP_NAME,
        resolved_settings.APP_VERSION,
        resolved_settings.APP_ENV,
    )
    return application


app = create_app()
