"""Persist provider identities for safe durable execution resumption."""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "d33f5df817a2"
down_revision: Union[str, Sequence[str], None] = "75b26f9a92ba"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("agent_executions") as batch_op:
        batch_op.add_column(sa.Column("ai_provider", sa.String(length=32), server_default="legacy", nullable=False))
        batch_op.add_column(sa.Column("ai_model", sa.String(length=128), server_default="legacy", nullable=False))
        batch_op.add_column(sa.Column("embedding_provider", sa.String(length=32), server_default="legacy", nullable=False))
        batch_op.add_column(sa.Column("embedding_identity", sa.String(length=160), server_default="legacy", nullable=False))


def downgrade() -> None:
    with op.batch_alter_table("agent_executions") as batch_op:
        batch_op.drop_column("embedding_identity")
        batch_op.drop_column("embedding_provider")
        batch_op.drop_column("ai_model")
        batch_op.drop_column("ai_provider")
