"""Accounts and explicit customer scopes for the HTTP application boundary."""

from datetime import datetime
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey, Index, Integer, String, Table, Column
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.db.base import Base, utc_now
from backend.app.db.types import UTCDateTime

if TYPE_CHECKING:
    from backend.app.models.customer import Customer


user_customer_scopes = Table(
    "user_customer_scopes",
    Base.metadata,
    Column("user_id", ForeignKey("app_users.id", ondelete="CASCADE"), primary_key=True),
    Column("customer_id", ForeignKey("customers.id", ondelete="CASCADE"), primary_key=True),
)


class AppUser(Base):
    """Application account. Passwords are one-way Argon2id hashes."""

    __tablename__ = "app_users"
    __table_args__ = (
        CheckConstraint("role IN ('CUSTOMER','APPROVER','ADMIN')", name="valid_role"),
        CheckConstraint("token_version >= 0", name="nonnegative_token_version"),
        Index("ix_app_users_role_active", "role", "is_active"),
    )

    email: Mapped[str] = mapped_column(String(320), unique=True, nullable=False, index=True)
    password_hash: Mapped[str] = mapped_column(String(512), nullable=False)
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    customer_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("customers.id", ondelete="RESTRICT"), unique=True, nullable=True
    )
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False)
    token_version: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now, nullable=False)
    customer: Mapped["Customer | None"] = relationship(foreign_keys=[customer_id])
    scopes: Mapped[list["Customer"]] = relationship(secondary=user_customer_scopes)
