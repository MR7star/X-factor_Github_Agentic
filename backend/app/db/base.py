from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, MetaData, Table, Uuid
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

NAMING_CONVENTION = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


def utc_now() -> datetime:
    """Return the current timezone-aware UTC datetime."""
    return datetime.now(UTC)


class Base(DeclarativeBase):
    """Shared UUID primary key and deterministic constraint naming."""

    metadata = MetaData(naming_convention=NAMING_CONVENTION)

    id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid4
    )

    @classmethod
    def __table_cls__(cls, *args: Any, **kwargs: Any) -> Table:
        table = Table(*args, **kwargs)
        # SQLite stores SQLAlchemy UUIDs as lowercase hex in text columns.
        table.append_constraint(
            CheckConstraint(
                "typeof(id) = 'text' AND length(id) = 32 "
                "AND length(CAST(id AS BLOB)) = 32 AND id NOT GLOB '*[^0-9a-f]*'",
                name="uuid_id",
            ).ddl_if(dialect="sqlite")
        )
        return table
