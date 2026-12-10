from datetime import date, datetime
from uuid import UUID

from sqlalchemy import Boolean, CheckConstraint, Date, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.db.base import Base, utc_now
from backend.app.db.types import UTCDateTime

class PolicyDocument(Base):
    """Versioned metadata for a locally maintained policy source."""

    __tablename__ = "policy_documents"
    __table_args__ = (
        UniqueConstraint("policy_identifier", "version", name="uq_policy_documents_identifier_version"),
        CheckConstraint("length(policy_identifier) > 0", name="nonempty_identifier"),
        CheckConstraint("length(title) > 0", name="nonempty_title"),
        CheckConstraint("length(content_hash) = 64", name="sha256_hash"),
    )

    policy_identifier: Mapped[str] = mapped_column(String(96), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    version: Mapped[str] = mapped_column(String(32), nullable=False)
    source: Mapped[str] = mapped_column(String(500), nullable=False)
    effective_date: Mapped[date] = mapped_column(Date, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, index=True)
    category: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    embedding_model: Mapped[str] = mapped_column(String(128), nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now, nullable=False)

    chunks: Mapped[list["PolicyChunk"]] = relationship(
        back_populates="document", cascade="all, delete-orphan", passive_deletes=True,
        order_by="PolicyChunk.ordinal",
    )


class PolicyChunk(Base):
    """Section-aware searchable excerpt and the source embedding for index rebuilds."""

    __tablename__ = "policy_chunks"
    __table_args__ = (
        UniqueConstraint("chunk_identifier", name="uq_policy_chunks_chunk_identifier"),
        UniqueConstraint("document_id", "ordinal", name="uq_policy_chunks_document_ordinal"),
        CheckConstraint("ordinal >= 0", name="nonnegative_ordinal"),
        CheckConstraint("length(chunk_identifier) = 64", name="sha256_chunk_identifier"),
    )

    document_id: Mapped[UUID] = mapped_column(
        ForeignKey("policy_documents.id", ondelete="CASCADE"), nullable=False, index=True,
    )
    chunk_identifier: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    ordinal: Mapped[int] = mapped_column(Integer, nullable=False)
    section_identifier: Mapped[str] = mapped_column(String(128), nullable=False)
    section_title: Mapped[str] = mapped_column(String(240), nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    embedding_json: Mapped[str] = mapped_column(Text, nullable=False)
    embedding_model: Mapped[str] = mapped_column(String(128), nullable=False)

    document: Mapped[PolicyDocument] = relationship(back_populates="chunks")
