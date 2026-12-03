from collections.abc import Generator
from functools import lru_cache
import logging

from fastapi import Request
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session, sessionmaker

from backend.app.core.config import get_settings
from backend.app.exceptions.base import AppException

logger = logging.getLogger(__name__)


def create_db_engine(database_url: str) -> Engine:
    """Create a SQLAlchemy Engine for the given database URL."""
    return create_engine(database_url, pool_pre_ping=True)


def create_session_factory(engine: Engine) -> sessionmaker[Session]:
    """Create a configured SQLAlchemy session factory."""
    return sessionmaker(
        bind=engine,
        autocommit=False,
        autoflush=False,
        expire_on_commit=False,
    )


@lru_cache
def get_engine() -> Engine:
    """Return the cached application Engine from centralized configuration."""
    settings = get_settings()
    if not settings.DATABASE_URL:
        raise AppException(
            message="DATABASE_URL is not configured.",
            error_code="DATABASE_NOT_CONFIGURED",
            status_code=503,
        )
    return create_db_engine(settings.DATABASE_URL)


@lru_cache
def get_session_factory() -> sessionmaker[Session]:
    """Return the cached session factory."""
    return create_session_factory(get_engine())


def get_db(request: Request | None = None) -> Generator[Session, None, None]:
    """FastAPI dependency yielding a managed database session."""
    if request is not None and getattr(request.app.state, "session_factory", None):
        session_factory: sessionmaker[Session] = request.app.state.session_factory
    else:
        session_factory = get_session_factory()

    session = session_factory()
    try:
        yield session
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def check_database_connectivity(engine: Engine) -> bool:
    """Execute a lightweight query to verify database connectivity."""
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
        return True
    except Exception as exc:
        logger.error("Database connectivity check failed: %s", exc)
        return False
