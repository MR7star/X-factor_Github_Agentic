from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import Engine

from backend.app.core.config import Settings, get_settings
from backend.app.db.session import check_database_connectivity, create_db_engine, get_engine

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
    db_engine: Engine | None = getattr(request.app.state, "db_engine", None)
    if db_engine is None:
        settings: Settings = request.app.state.settings
        if not settings.DATABASE_URL:
            return JSONResponse(
                status_code=503,
                content=ReadinessResponse(
                    status="unhealthy", database="unconfigured"
                ).model_dump(),
            )
        db_engine = (
            get_engine()
            if settings.DATABASE_URL == get_settings().DATABASE_URL
            else create_db_engine(settings.DATABASE_URL)
        )

    if check_database_connectivity(db_engine):
        return ReadinessResponse(status="ready", database="connected")

    return JSONResponse(
        status_code=503,
        content=ReadinessResponse(
            status="unhealthy", database="disconnected"
        ).model_dump(),
    )
