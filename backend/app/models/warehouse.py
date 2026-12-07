from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.db.base import Base, utc_now
from backend.app.db.types import UTCDateTime

if TYPE_CHECKING:
    from backend.app.models.inventory import Inventory


class Warehouse(Base):
    """Physical fulfillment warehouse record."""

    __tablename__ = "warehouses"

    name: Mapped[str] = mapped_column(String(255), nullable=False)
    location: Mapped[str] = mapped_column(String(255), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utc_now, nullable=False
    )

    inventory_records: Mapped[list["Inventory"]] = relationship(
        back_populates="warehouse", cascade="all, delete", passive_deletes=True
    )
