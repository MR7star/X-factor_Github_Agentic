from decimal import Decimal
import os
from pathlib import Path
import tempfile

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import Engine, create_engine, event, inspect
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.core.config import Settings
from backend.app.db.base import Base
from backend.app.db.session import create_session_factory
from backend.app.main import create_app
from backend.app.models import (
    Customer,
    Inventory,
    Order,
    OrderItem,
    OrderStatus,
    Payment,
    PaymentStatus,
    Product,
    Refund,
    RefundStatus,
    Warehouse,
)


def _enable_sqlite_fks(engine: Engine) -> None:
    @event.listens_for(engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, _connection_record) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()


@pytest.fixture()
def isolated_engine() -> Engine:
    """Create an isolated in-memory SQLite engine for unit/schema tests."""
    engine = create_engine(
        "sqlite:///:memory:", connect_args={"check_same_thread": False}
    )
    _enable_sqlite_fks(engine)
    Base.metadata.create_all(bind=engine)
    try:
        yield engine
    finally:
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


@pytest.fixture()
def db_session(isolated_engine: Engine) -> Session:
    """Provide a transactional database session bound to the isolated engine."""
    session_factory = create_session_factory(isolated_engine)
    session = session_factory()
    try:
        yield session
    finally:
        session.close()


def test_database_session_creation(isolated_engine: Engine) -> None:
    session_factory = create_session_factory(isolated_engine)
    with session_factory() as session:
        assert isinstance(session, Session)
        assert session.bind is isolated_engine


def test_customer_creation_and_retrieval(db_session: Session) -> None:
    customer = Customer(
        name="Alex Mercer",
        email="alex.mercer@example.com",
        phone="+1-555-0100",
    )
    db_session.add(customer)
    db_session.commit()

    fetched = db_session.query(Customer).filter_by(email="alex.mercer@example.com").one()
    assert fetched.id is not None
    assert fetched.name == "Alex Mercer"
    assert fetched.created_at is not None
    assert fetched.updated_at is not None


def test_product_creation(db_session: Session) -> None:
    product = Product(
        sku="SKU-WH-100",
        name="Wireless Headphones",
        description="Noise-cancelling over-ear headphones",
        unit_price=Decimal("129.99"),
        is_active=True,
    )
    db_session.add(product)
    db_session.commit()

    fetched = db_session.query(Product).filter_by(sku="SKU-WH-100").one()
    assert fetched.name == "Wireless Headphones"
    assert fetched.unit_price == Decimal("129.99")
    assert fetched.is_active is True


def test_order_customer_relationship(db_session: Session) -> None:
    customer = Customer(name="Jane Doe", email="jane.doe@example.com")
    db_session.add(customer)
    db_session.flush()

    order = Order(
        order_number="ORD-1001",
        customer_id=customer.id,
        status=OrderStatus.CONFIRMED,
        total_amount=Decimal("250.00"),
    )
    db_session.add(order)
    db_session.commit()

    db_session.refresh(customer)
    assert len(customer.orders) == 1
    assert customer.orders[0].order_number == "ORD-1001"
    assert order.customer.email == "jane.doe@example.com"


def test_order_item_relationships(db_session: Session) -> None:
    customer = Customer(name="Sam Smith", email="sam@example.com")
    product = Product(sku="SKU-KB-01", name="Mechanical Keyboard", unit_price=Decimal("85.50"))
    db_session.add_all([customer, product])
    db_session.flush()

    order = Order(
        order_number="ORD-1002",
        customer_id=customer.id,
        status=OrderStatus.PROCESSING,
        total_amount=Decimal("171.00"),
    )
    db_session.add(order)
    db_session.flush()

    item = OrderItem(
        order_id=order.id,
        product_id=product.id,
        quantity=2,
        unit_price=Decimal("85.50"),
        subtotal=Decimal("171.00"),
    )
    db_session.add(item)
    db_session.commit()

    db_session.refresh(order)
    assert len(order.items) == 1
    assert order.items[0].product.sku == "SKU-KB-01"
    assert order.items[0].quantity == 2


def test_inventory_uniqueness(db_session: Session) -> None:
    product = Product(sku="SKU-UNQ-1", name="USB-C Hub", unit_price=Decimal("45.00"))
    warehouse = Warehouse(name="East Hub", location="Newark, NJ")
    db_session.add_all([product, warehouse])
    db_session.flush()

    inv1 = Inventory(
        product_id=product.id,
        warehouse_id=warehouse.id,
        quantity_available=10,
        quantity_reserved=2,
    )
    db_session.add(inv1)
    db_session.commit()

    inv2 = Inventory(
        product_id=product.id,
        warehouse_id=warehouse.id,
        quantity_available=5,
        quantity_reserved=0,
    )
    db_session.add(inv2)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()


def test_negative_inventory_constraint(db_session: Session) -> None:
    product = Product(sku="SKU-NEG-1", name="Webcam", unit_price=Decimal("60.00"))
    warehouse = Warehouse(name="West Hub", location="Reno, NV")
    db_session.add_all([product, warehouse])
    db_session.flush()

    bad_inv = Inventory(
        product_id=product.id,
        warehouse_id=warehouse.id,
        quantity_available=-1,
        quantity_reserved=0,
    )
    db_session.add(bad_inv)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()


def test_non_positive_quantity_and_amount_constraints(db_session: Session) -> None:
    customer = Customer(name="Constraint User", email="constraint@example.com")
    product = Product(sku="SKU-CON-1", name="Mouse", unit_price=Decimal("30.00"))
    db_session.add_all([customer, product])
    db_session.flush()

    order = Order(
        order_number="ORD-1003",
        customer_id=customer.id,
        status=OrderStatus.PENDING,
        total_amount=Decimal("30.00"),
    )
    db_session.add(order)
    db_session.flush()

    bad_item = OrderItem(
        order_id=order.id,
        product_id=product.id,
        quantity=0,
        unit_price=Decimal("30.00"),
        subtotal=Decimal("0.00"),
    )
    db_session.add(bad_item)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()

    bad_payment = Payment(
        order_id=order.id,
        amount=Decimal("0.00"),
        status=PaymentStatus.PENDING,
        payment_reference="PAY-ZERO-1",
    )
    db_session.add(bad_payment)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()


def test_payment_and_refund_relationships(db_session: Session) -> None:
    customer = Customer(name="Refund User", email="refund@example.com")
    db_session.add(customer)
    db_session.flush()

    order = Order(
        order_number="ORD-1004",
        customer_id=customer.id,
        status=OrderStatus.DELIVERED,
        total_amount=Decimal("120.00"),
    )
    db_session.add(order)
    db_session.flush()

    payment = Payment(
        order_id=order.id,
        amount=Decimal("120.00"),
        status=PaymentStatus.CAPTURED,
        payment_reference="PAY-1004",
    )
    db_session.add(payment)
    db_session.flush()

    refund = Refund(
        payment_id=payment.id,
        amount=Decimal("120.00"),
        status=RefundStatus.PROCESSED,
        refund_reference="REF-1004",
        reason="Item out of stock for replacement",
    )
    db_session.add(refund)
    db_session.commit()

    db_session.refresh(payment)
    assert len(payment.refunds) == 1
    assert payment.refunds[0].refund_reference == "REF-1004"
    assert refund.payment.order.order_number == "ORD-1004"


def test_monetary_precision(db_session: Session) -> None:
    customer = Customer(name="Precision User", email="precision@example.com")
    product = Product(
        sku="SKU-PREC-1",
        name="Precision Cable",
        unit_price=Decimal("19.99"),
    )
    db_session.add_all([customer, product])
    db_session.flush()

    order = Order(
        order_number="ORD-1005",
        customer_id=customer.id,
        status=OrderStatus.CONFIRMED,
        total_amount=Decimal("59.97"),
    )
    db_session.add(order)
    db_session.commit()

    fetched = db_session.query(Order).filter_by(order_number="ORD-1005").one()
    assert isinstance(fetched.total_amount, Decimal)
    assert fetched.total_amount == Decimal("59.97")
    assert fetched.total_amount + Decimal("0.03") == Decimal("60.00")


def test_alembic_migration_upgrade_and_downgrade() -> None:
    repo_root = Path(__file__).resolve().parents[2]
    alembic_ini = repo_root / "alembic.ini"

    with tempfile.TemporaryDirectory() as tmp_dir:
        db_path = Path(tmp_dir) / "migration_test.db"
        db_url = f"sqlite:///{db_path.as_posix()}"

        cfg = Config(str(alembic_ini))
        cfg.set_main_option("sqlalchemy.url", db_url)

        command.upgrade(cfg, "head")

        engine = create_engine(db_url)
        try:
            tables = set(inspect(engine).get_table_names())
            expected_tables = {
                "customers",
                "products",
                "orders",
                "order_items",
                "warehouses",
                "inventories",
                "payments",
                "refunds",
                "alembic_version",
            }
            assert expected_tables.issubset(tables)
        finally:
            engine.dispose()

        command.downgrade(cfg, "base")

        engine = create_engine(db_url)
        try:
            tables_after = set(inspect(engine).get_table_names())
            assert tables_after == {"alembic_version"}
        finally:
            engine.dispose()


def test_database_readiness_endpoint(isolated_engine: Engine) -> None:
    app_ready = create_app(settings=Settings(DATABASE_URL=None))
    app_ready.state.db_engine = isolated_engine
    client_ready = TestClient(app_ready)

    ready_resp = client_ready.get("/health/ready")
    assert ready_resp.status_code == 200
    assert ready_resp.json() == {"status": "ready", "database": "connected"}

    # Lightweight /health still works without DB
    assert client_ready.get("/health").status_code == 200

    # Unconfigured DATABASE_URL returns 503
    app_unconfigured = create_app(settings=Settings(DATABASE_URL=None))
    client_unconfigured = TestClient(app_unconfigured)
    unconf_resp = client_unconfigured.get("/health/ready")
    assert unconf_resp.status_code == 503
    assert unconf_resp.json() == {"status": "unhealthy", "database": "unconfigured"}

    # Unreachable DB returns 503
    bad_engine = create_engine(
        "postgresql+psycopg://invalid:invalid@127.0.0.1:59999/nonexistent",
        connect_args={"connect_timeout": 1},
    )
    try:
        app_down = create_app(settings=Settings(DATABASE_URL=None))
        app_down.state.db_engine = bad_engine
        client_down = TestClient(app_down)
        down_resp = client_down.get("/health/ready")
        assert down_resp.status_code == 503
        assert down_resp.json() == {"status": "unhealthy", "database": "disconnected"}
    finally:
        bad_engine.dispose()


@pytest.mark.skipif(
    not os.getenv("TEST_DATABASE_URL"),
    reason="PostgreSQL integration test skipped: TEST_DATABASE_URL is not set.",
)
def test_postgresql_live_connectivity_and_migrations() -> None:
    pg_url = os.environ["TEST_DATABASE_URL"]
    engine = create_engine(pg_url)
    try:
        app = create_app(settings=Settings(DATABASE_URL=pg_url))
        app.state.db_engine = engine
        client = TestClient(app)
        resp = client.get("/health/ready")
        assert resp.status_code == 200
        assert resp.json() == {"status": "ready", "database": "connected"}
    finally:
        engine.dispose()
