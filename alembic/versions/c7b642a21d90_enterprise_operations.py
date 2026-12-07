"""Add persistent enterprise refund and replacement operations.

Revision ID: c7b642a21d90
Revises: 21e8719ba39b
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = "c7b642a21d90"
down_revision: str = "21e8719ba39b"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _uuid_check(name: str) -> sa.CheckConstraint:
    return sa.CheckConstraint(
        "typeof(id) = 'text' AND length(id) = 32 "
        "AND length(CAST(id AS BLOB)) = 32 AND id NOT GLOB '*[^0-9a-f]*'",
        name=op.f(name),
    ).ddl_if(dialect="sqlite")


def upgrade() -> None:
    op.create_table(
        "replacements",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("order_item_id", sa.Uuid(), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("idempotency_key", sa.String(length=128), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        _uuid_check("ck_replacements_uuid_id"),
        sa.CheckConstraint(
            "quantity = CAST(quantity AS INTEGER) AND quantity > 0",
            name=op.f("ck_replacements_positive_quantity"),
        ),
        sa.ForeignKeyConstraint(
            ["order_item_id"], ["order_items.id"],
            name=op.f("fk_replacements_order_item_id_order_items"), ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_replacements")),
    )
    op.create_index(op.f("ix_replacements_idempotency_key"), "replacements", ["idempotency_key"], unique=True)
    op.create_index(op.f("ix_replacements_order_item_id"), "replacements", ["order_item_id"])

    op.create_table(
        "replacement_allocations",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("replacement_id", sa.Uuid(), nullable=False),
        sa.Column("inventory_id", sa.Uuid(), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        _uuid_check("ck_replacement_allocations_uuid_id"),
        sa.CheckConstraint(
            "quantity = CAST(quantity AS INTEGER) AND quantity > 0",
            name=op.f("ck_replacement_allocations_positive_quantity"),
        ),
        sa.ForeignKeyConstraint(
            ["inventory_id"], ["inventories.id"],
            name=op.f("fk_replacement_allocations_inventory_id_inventories"), ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["replacement_id"], ["replacements.id"],
            name=op.f("fk_replacement_allocations_replacement_id_replacements"), ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_replacement_allocations")),
        sa.UniqueConstraint("replacement_id", "inventory_id", name="uq_replacement_inventory"),
    )
    op.create_index(
        op.f("ix_replacement_allocations_inventory_id"), "replacement_allocations", ["inventory_id"]
    )

    op.add_column("refunds", sa.Column("idempotency_key", sa.String(length=128), nullable=True))
    op.create_index(op.f("ix_refunds_idempotency_key"), "refunds", ["idempotency_key"], unique=True)


def downgrade() -> None:
    # Return stock held solely by the replacement records this downgrade removes.
    op.execute("""
        UPDATE inventories
        SET quantity_available = quantity_available + holds.quantity,
            quantity_reserved = quantity_reserved - holds.quantity,
            updated_at = CURRENT_TIMESTAMP
        FROM (
            SELECT inventory_id, SUM(quantity) AS quantity
            FROM replacement_allocations
            GROUP BY inventory_id
        ) AS holds
        WHERE inventories.id = holds.inventory_id
    """)
    op.drop_table("replacement_allocations")
    op.drop_table("replacements")
    op.drop_index(op.f("ix_refunds_idempotency_key"), table_name="refunds")
    op.drop_column("refunds", "idempotency_key")
