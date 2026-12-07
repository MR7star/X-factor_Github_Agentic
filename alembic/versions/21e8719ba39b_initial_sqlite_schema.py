"""initial SQLite schema

Revision ID: 21e8719ba39b
Revises: None
Create Date: 2026-12-08 00:15:33.069634

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = '21e8719ba39b'
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _sqlite_uuid_check(name: str) -> sa.CheckConstraint:
    return sa.CheckConstraint(
        "typeof(id) = 'text' AND length(id) = 32 "
        "AND length(CAST(id AS BLOB)) = 32 AND id NOT GLOB '*[^0-9a-f]*'",
        name=op.f(name),
    ).ddl_if(dialect="sqlite")


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        'customers',
        sa.Column('name', sa.String(length=255), nullable=False),
        sa.Column('email', sa.String(length=320), nullable=False),
        sa.Column('phone', sa.String(length=32), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('id', sa.Uuid(), nullable=False),
        _sqlite_uuid_check('ck_customers_uuid_id'),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_customers')),
    )
    with op.batch_alter_table('customers', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_customers_email'), ['email'], unique=True)

    op.create_table(
        'products',
        sa.Column('sku', sa.String(length=64), nullable=False),
        sa.Column('name', sa.String(length=255), nullable=False),
        sa.Column('description', sa.Text(), nullable=True),
        sa.Column('unit_price', sa.BigInteger(), nullable=False),
        sa.Column('is_active', sa.Boolean(create_constraint=True, name='active_status'), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('id', sa.Uuid(), nullable=False),
        _sqlite_uuid_check('ck_products_uuid_id'),
        sa.CheckConstraint(
            'unit_price = CAST(unit_price AS BIGINT) AND unit_price >= 0',
            name=op.f('ck_products_non_negative_unit_price'),
        ),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_products')),
    )
    with op.batch_alter_table('products', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_products_sku'), ['sku'], unique=True)

    op.create_table(
        'warehouses',
        sa.Column('name', sa.String(length=255), nullable=False),
        sa.Column('location', sa.String(length=255), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('id', sa.Uuid(), nullable=False),
        _sqlite_uuid_check('ck_warehouses_uuid_id'),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_warehouses')),
    )
    op.create_table(
        'inventories',
        sa.Column('product_id', sa.Uuid(), nullable=False),
        sa.Column('warehouse_id', sa.Uuid(), nullable=False),
        sa.Column('quantity_available', sa.Integer(), nullable=False),
        sa.Column('quantity_reserved', sa.Integer(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('id', sa.Uuid(), nullable=False),
        _sqlite_uuid_check('ck_inventories_uuid_id'),
        sa.CheckConstraint(
            'quantity_available = CAST(quantity_available AS INTEGER) AND quantity_available >= 0',
            name=op.f('ck_inventories_non_negative_quantity_available'),
        ),
        sa.CheckConstraint(
            'quantity_reserved = CAST(quantity_reserved AS INTEGER) AND quantity_reserved >= 0',
            name=op.f('ck_inventories_non_negative_quantity_reserved'),
        ),
        sa.ForeignKeyConstraint(
            ['product_id'], ['products.id'],
            name=op.f('fk_inventories_product_id_products'),
            ondelete='CASCADE',
        ),
        sa.ForeignKeyConstraint(
            ['warehouse_id'], ['warehouses.id'],
            name=op.f('fk_inventories_warehouse_id_warehouses'),
            ondelete='CASCADE',
        ),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_inventories')),
        sa.UniqueConstraint('product_id', 'warehouse_id', name='uq_inventories_product_warehouse'),
    )
    with op.batch_alter_table('inventories', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_inventories_product_id'), ['product_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_inventories_warehouse_id'), ['warehouse_id'], unique=False)

    op.create_table(
        'orders',
        sa.Column('order_number', sa.String(length=64), nullable=False),
        sa.Column('customer_id', sa.Uuid(), nullable=False),
        sa.Column(
            'status',
            sa.Enum(
                'PENDING',
                'CONFIRMED',
                'PROCESSING',
                'SHIPPED',
                'DELIVERED',
                'CANCELLED',
                'REFUNDED',
                'REPLACED',
                name='orderstatus',
                native_enum=False,
                create_constraint=True,
                length=32,
            ),
            nullable=False,
        ),
        sa.Column('total_amount', sa.BigInteger(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('id', sa.Uuid(), nullable=False),
        _sqlite_uuid_check('ck_orders_uuid_id'),
        sa.CheckConstraint(
            'total_amount = CAST(total_amount AS BIGINT) AND total_amount >= 0',
            name=op.f('ck_orders_non_negative_total_amount'),
        ),
        sa.ForeignKeyConstraint(
            ['customer_id'], ['customers.id'],
            name=op.f('fk_orders_customer_id_customers'),
            ondelete='RESTRICT',
        ),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_orders')),
    )
    with op.batch_alter_table('orders', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_orders_customer_id'), ['customer_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_orders_order_number'), ['order_number'], unique=True)
        batch_op.create_index(batch_op.f('ix_orders_status'), ['status'], unique=False)

    op.create_table(
        'order_items',
        sa.Column('order_id', sa.Uuid(), nullable=False),
        sa.Column('product_id', sa.Uuid(), nullable=False),
        sa.Column('quantity', sa.Integer(), nullable=False),
        sa.Column('unit_price', sa.BigInteger(), nullable=False),
        sa.Column('subtotal', sa.BigInteger(), nullable=False),
        sa.Column('id', sa.Uuid(), nullable=False),
        _sqlite_uuid_check('ck_order_items_uuid_id'),
        sa.CheckConstraint(
            'quantity = CAST(quantity AS INTEGER) AND quantity > 0',
            name=op.f('ck_order_items_positive_quantity'),
        ),
        sa.CheckConstraint(
            'subtotal = CAST(subtotal AS BIGINT) AND subtotal >= 0',
            name=op.f('ck_order_items_non_negative_subtotal'),
        ),
        sa.CheckConstraint(
            'unit_price = CAST(unit_price AS BIGINT) AND unit_price >= 0',
            name=op.f('ck_order_items_non_negative_unit_price'),
        ),
        sa.ForeignKeyConstraint(
            ['order_id'], ['orders.id'],
            name=op.f('fk_order_items_order_id_orders'),
            ondelete='CASCADE',
        ),
        sa.ForeignKeyConstraint(
            ['product_id'], ['products.id'],
            name=op.f('fk_order_items_product_id_products'),
            ondelete='RESTRICT',
        ),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_order_items')),
    )
    with op.batch_alter_table('order_items', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_order_items_order_id'), ['order_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_order_items_product_id'), ['product_id'], unique=False)

    op.create_table(
        'payments',
        sa.Column('order_id', sa.Uuid(), nullable=False),
        sa.Column('amount', sa.BigInteger(), nullable=False),
        sa.Column(
            'status',
            sa.Enum(
                'PENDING',
                'AUTHORIZED',
                'CAPTURED',
                'FAILED',
                'REFUNDED',
                'PARTIALLY_REFUNDED',
                name='paymentstatus',
                native_enum=False,
                create_constraint=True,
                length=32,
            ),
            nullable=False,
        ),
        sa.Column('payment_reference', sa.String(length=128), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('id', sa.Uuid(), nullable=False),
        _sqlite_uuid_check('ck_payments_uuid_id'),
        sa.CheckConstraint(
            'amount = CAST(amount AS BIGINT) AND amount > 0',
            name=op.f('ck_payments_positive_payment_amount'),
        ),
        sa.ForeignKeyConstraint(
            ['order_id'], ['orders.id'],
            name=op.f('fk_payments_order_id_orders'),
            ondelete='RESTRICT',
        ),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_payments')),
    )
    with op.batch_alter_table('payments', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_payments_order_id'), ['order_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_payments_payment_reference'), ['payment_reference'], unique=True)
        batch_op.create_index(batch_op.f('ix_payments_status'), ['status'], unique=False)

    op.create_table(
        'refunds',
        sa.Column('payment_id', sa.Uuid(), nullable=False),
        sa.Column('amount', sa.BigInteger(), nullable=False),
        sa.Column(
            'status',
            sa.Enum(
                'PENDING',
                'APPROVED',
                'PROCESSED',
                'FAILED',
                'REJECTED',
                name='refundstatus',
                native_enum=False,
                create_constraint=True,
                length=32,
            ),
            nullable=False,
        ),
        sa.Column('refund_reference', sa.String(length=128), nullable=False),
        sa.Column('reason', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('id', sa.Uuid(), nullable=False),
        _sqlite_uuid_check('ck_refunds_uuid_id'),
        sa.CheckConstraint(
            'amount = CAST(amount AS BIGINT) AND amount > 0',
            name=op.f('ck_refunds_positive_refund_amount'),
        ),
        sa.ForeignKeyConstraint(
            ['payment_id'], ['payments.id'],
            name=op.f('fk_refunds_payment_id_payments'),
            ondelete='RESTRICT',
        ),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_refunds')),
    )
    with op.batch_alter_table('refunds', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_refunds_payment_id'), ['payment_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_refunds_refund_reference'), ['refund_reference'], unique=True)
        batch_op.create_index(batch_op.f('ix_refunds_status'), ['status'], unique=False)



def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('refunds', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_refunds_status'))
        batch_op.drop_index(batch_op.f('ix_refunds_refund_reference'))
        batch_op.drop_index(batch_op.f('ix_refunds_payment_id'))

    op.drop_table('refunds')
    with op.batch_alter_table('payments', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_payments_status'))
        batch_op.drop_index(batch_op.f('ix_payments_payment_reference'))
        batch_op.drop_index(batch_op.f('ix_payments_order_id'))

    op.drop_table('payments')
    with op.batch_alter_table('order_items', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_order_items_product_id'))
        batch_op.drop_index(batch_op.f('ix_order_items_order_id'))

    op.drop_table('order_items')
    with op.batch_alter_table('orders', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_orders_status'))
        batch_op.drop_index(batch_op.f('ix_orders_order_number'))
        batch_op.drop_index(batch_op.f('ix_orders_customer_id'))

    op.drop_table('orders')
    with op.batch_alter_table('inventories', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_inventories_warehouse_id'))
        batch_op.drop_index(batch_op.f('ix_inventories_product_id'))

    op.drop_table('inventories')
    op.drop_table('warehouses')
    with op.batch_alter_table('products', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_products_sku'))

    op.drop_table('products')
    with op.batch_alter_table('customers', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_customers_email'))

    op.drop_table('customers')
