import logging

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy.exc import SQLAlchemyError

from backend.app.core.config import Settings
from backend.app.db.session import Database, check_database_connectivity

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Health"])


class HealthResponse(BaseModel):
    """Response schema for the lightweight application health check."""

    status: str
    application: str
    version: str


class ReadinessResponse(BaseModel):
    """Response schema for database readiness check."""

    status: str
    database: str


@router.get("/health", response_model=HealthResponse, status_code=200)
def health_check(request: Request) -> HealthResponse:
    """Return service health status and configured application metadata."""
    settings: Settings = request.app.state.settings
    return HealthResponse(
        status="healthy",
        application=settings.APP_NAME,
        version=settings.APP_VERSION,
    )


@router.get(
    "/health/ready",
    response_model=ReadinessResponse,
    responses={503: {"model": ReadinessResponse}},
)
def readiness_check(request: Request) -> JSONResponse | ReadinessResponse:
    """Verify actual database connectivity before marking service ready."""
    settings: Settings = request.app.state.settings
    if not settings.DATABASE_URL:
        return JSONResponse(
            status_code=503,
            content=ReadinessResponse(
                status="unhealthy", database="unconfigured"
            ).model_dump(),
        )

    database: Database = request.app.state.database
    try:
        connected = check_database_connectivity(database.engine)
    except (SQLAlchemyError, OSError, ValueError, ImportError):
        connected = False

    if connected:
        return ReadinessResponse(status="ready", database="connected")

    logger.warning("Database connectivity check failed")
    return JSONResponse(
        status_code=503,
        content=ReadinessResponse(
            status="unhealthy", database="disconnected"
        ).model_dump(),
    )
