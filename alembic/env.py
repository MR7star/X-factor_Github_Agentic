from logging.config import fileConfig

from alembic import context
from alembic.autogenerate.api import AutogenContext
from sqlalchemy import pool
from sqlalchemy.engine import make_url

from backend.app.core.config import get_settings
from backend.app.db.base import Base
from backend.app.db.session import create_db_engine
from backend.app.db.types import MinorUnits, UTCDateTime
import backend.app.models  # noqa: F401 - register all ORM models for autogenerate

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name, disable_existing_loggers=False)

target_metadata = Base.metadata


def _resolve_database_url() -> str:
    """Resolve database URL from Alembic config or centralized settings."""
    configured_url = config.get_main_option("sqlalchemy.url")
    if configured_url:
        return configured_url

    settings = get_settings()
    if settings.DATABASE_URL:
        return settings.DATABASE_URL

    raise RuntimeError(
        "DATABASE_URL is not configured. Set DATABASE_URL in environment or .env."
    )


def _render_item(
    item_type: str, item: object, _autogen_context: AutogenContext
) -> str | bool:
    if item_type == "type" and isinstance(item, (MinorUnits, UTCDateTime)):
        # Revisions describe the storage schema and stay independent of ORM behavior.
        return f"sa.{item.impl!r}"
    return False


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode."""
    url = _resolve_database_url()
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        compare_type=True,
        transactional_ddl=True if make_url(url).get_backend_name() == "sqlite" else None,
    )

    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    """Run migrations in 'online' mode."""
    connectable = create_db_engine(_resolve_database_url(), poolclass=pool.NullPool)
    try:
        with connectable.connect() as connection:
            is_sqlite = connection.dialect.name == "sqlite"
            context.configure(
                connection=connection,
                target_metadata=target_metadata,
                compare_type=True,
                render_as_batch=is_sqlite,
                render_item=_render_item,
                transactional_ddl=True if is_sqlite else None,
            )

            with context.begin_transaction():
                context.run_migrations()
    finally:
        connectable.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
