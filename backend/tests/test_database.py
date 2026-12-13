from collections.abc import Iterator
from datetime import UTC, datetime, timedelta, timezone
from decimal import Decimal, localcontext
from pathlib import Path
from typing import Annotated
from uuid import UUID, uuid4

from alembic import command
from alembic.config import Config
from fastapi import Depends, HTTPException
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import Engine, inspect, literal, select, text
from sqlalchemy.exc import IntegrityError, StatementError
from sqlalchemy.orm import Session

from backend.app.core.config import Settings
from backend.app.db.session import (
    check_database_connectivity,
    create_db_engine,
    create_session_factory,
    get_db,
)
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


def _migration_config(database_url: str) -> Config:
    alembic_ini = Path(__file__).resolve().parents[2] / "alembic.ini"
    config = Config(str(alembic_ini))
    config.set_main_option("sqlalchemy.url", database_url.replace("%", "%%"))
    return config


@pytest.fixture()
def database_url(tmp_path: Path) -> str:
    return f"sqlite:///{(tmp_path / 'database' / 'test.db').as_posix()}"


@pytest.fixture()
def isolated_engine(database_url: str) -> Iterator[Engine]:
    """Use the deployed schema and engine against a fresh temporary database."""
    command.upgrade(_migration_config(database_url), "head")
    engine = create_db_engine(database_url)
    try:
        yield engine
    finally:
        engine.dispose()


@pytest.fixture()
def db_session(isolated_engine: Engine) -> Iterator[Session]:
    """Provide a transactional database session bound to the isolated engine."""
    session_factory = create_session_factory(isolated_engine)
    with session_factory() as session:
        yield session


def test_database_session_creation(isolated_engine: Engine) -> None:
    session_factory = create_session_factory(isolated_engine)
    with session_factory() as session:
        assert isinstance(session, Session)
        assert session.bind is isolated_engine
        assert session.scalar(text("SELECT 1")) == 1
    assert check_database_connectivity(isolated_engine)
    with isolated_engine.connect() as first, isolated_engine.connect() as second:
        for connection in (first, second):
            assert connection.exec_driver_sql("PRAGMA foreign_keys").scalar_one() == 1


def test_default_database_url(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DATABASE_URL", raising=False)
    assert Settings(_env_file=None).DATABASE_URL == "sqlite:///./data/xfactor.db"


def test_customer_creation_and_retrieval(db_session: Session) -> None:
    customer = Customer(
        name="Alex Mercer",
        email="alex.mercer@example.com",
        phone="+1-555-0100",
    )
    db_session.add(customer)
    db_session.commit()
    db_session.expunge_all()

    fetched = db_session.scalars(select(Customer).filter_by(email=customer.email)).one()
    assert isinstance(fetched.id, UUID)
    assert fetched.name == "Alex Mercer"
    assert fetched.phone == "+1-555-0100"
    assert fetched.created_at.tzinfo is UTC
    assert fetched.updated_at.tzinfo is UTC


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

    db_session.expunge_all()
    fetched = db_session.scalars(select(Product).filter_by(sku=product.sku)).one()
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


@pytest.mark.parametrize(
    ("available", "reserved", "constraint"),
    [(-1, 0, "quantity_available"), (0, -1, "quantity_reserved"), (0, 1.5, "quantity_reserved")],
)
def test_inventory_quantity_constraints(
    db_session: Session, available: int, reserved: int | float, constraint: str
) -> None:
    product = Product(sku="SKU-NEG-1", name="Webcam", unit_price=Decimal("60.00"))
    warehouse = Warehouse(name="West Hub", location="Reno, NV")
    db_session.add_all([product, warehouse])
    db_session.flush()

    bad_inv = Inventory(
        product_id=product.id,
        warehouse_id=warehouse.id,
        quantity_available=available,
        quantity_reserved=reserved,
    )
    db_session.add(bad_inv)
    with pytest.raises(IntegrityError, match=constraint):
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
    payment = Payment(order=order, amount=Decimal("30.00"), payment_reference="PAY-CON")
    db_session.add(payment)
    db_session.commit()

    invalid_item = OrderItem(
        order_id=order.id,
        product_id=product.id,
        quantity=0,
        unit_price=Decimal("30.00"),
        subtotal=Decimal("0.00"),
    )
    invalid_payment = Payment(
        order_id=order.id,
        amount=Decimal("0.00"),
        status=PaymentStatus.PENDING,
        payment_reference="PAY-ZERO-1",
    )
    invalid_refund = Refund(
        payment_id=payment.id,
        amount=Decimal("-0.01"),
        refund_reference="REF-NEGATIVE",
        reason="Test",
    )
    for record, constraint in (
        (invalid_item, "positive_quantity"),
        (invalid_payment, "positive_payment_amount"),
        (invalid_refund, "positive_refund_amount"),
    ):
        with pytest.raises(IntegrityError, match=constraint), db_session.begin():
            db_session.add(record)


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


@pytest.fixture()
def domain_rows(db_session: Session) -> dict[str, UUID]:
    customer = Customer(name="Domain User", email="domain@example.com")
    product = Product(sku="SKU-DOMAIN", name="Test product", unit_price=Decimal("0.29"))
    order = Order(customer=customer, order_number="ORD-DOMAIN", total_amount=Decimal("0.87"))
    item = OrderItem(
        order=order, product=product, quantity=3, unit_price=Decimal("0.29"), subtotal=Decimal("0.87")
    )
    warehouse = Warehouse(name="Test warehouse", location="Test city")
    inventory = Inventory(product=product, warehouse=warehouse, quantity_available=8)
    payment = Payment(order=order, amount=Decimal("0.87"), payment_reference="PAY-DOMAIN")
    refund = Refund(
        payment=payment, amount=Decimal("0.29"), refund_reference="REF-DOMAIN", reason="Test"
    )
    db_session.add_all([item, inventory, refund])
    db_session.commit()
    return {
        row.__tablename__: row.id
        for row in (customer, product, order, item, warehouse, inventory, payment, refund)
    }


@pytest.mark.parametrize(
    ("model", "column"),
    [
        (Customer, "email"),
        (Product, "sku"),
        (Order, "order_number"),
        (Payment, "payment_reference"),
        (Refund, "refund_reference"),
    ],
)
def test_unique_business_keys(
    db_session: Session, domain_rows: dict[str, UUID], model: type, column: str
) -> None:
    table = model.__table__
    source = select(
        *(
            literal(uuid4(), type_=field.type) if field.primary_key else field
            for field in table.columns
        )
    ).where(table.c.id == domain_rows[table.name])
    duplicate = table.insert().from_select(table.columns.keys(), source)
    with pytest.raises(IntegrityError, match=rf"UNIQUE constraint failed: {table.name}\.{column}"):
        db_session.execute(duplicate)


@pytest.mark.parametrize(
    ("table", "foreign_key"),
    [
        ("orders", "customer_id"),
        ("order_items", "order_id"),
        ("order_items", "product_id"),
        ("inventories", "product_id"),
        ("inventories", "warehouse_id"),
        ("payments", "order_id"),
        ("refunds", "payment_id"),
    ],
)
def test_foreign_keys_reject_missing_parent(
    isolated_engine: Engine, domain_rows: dict[str, UUID], table: str, foreign_key: str
) -> None:
    with (
        pytest.raises(IntegrityError, match="FOREIGN KEY constraint failed"),
        isolated_engine.begin() as connection,
    ):
        connection.exec_driver_sql(
            f"UPDATE {table} SET {foreign_key} = ? WHERE id = ?",
            (uuid4().hex, domain_rows[table].hex),
        )


def test_parent_deletion_restricts_orders_and_cascades_inventory(
    db_session: Session, domain_rows: dict[str, UUID]
) -> None:
    with pytest.raises(IntegrityError, match="FOREIGN KEY constraint failed"), db_session.begin():
        customer = db_session.get(Customer, domain_rows["customers"])
        db_session.delete(customer)

    with db_session.begin():
        warehouse = db_session.get(Warehouse, domain_rows["warehouses"])
        db_session.delete(warehouse)
    assert db_session.get(Inventory, domain_rows["inventories"]) is None


@pytest.mark.parametrize("table", ["orders", "payments", "refunds"])
def test_database_rejects_unknown_status(
    isolated_engine: Engine, domain_rows: dict[str, UUID], table: str
) -> None:
    with pytest.raises(IntegrityError, match=f"ck_{table}_"), isolated_engine.begin() as connection:
        connection.exec_driver_sql(
            f"UPDATE {table} SET status = ? WHERE id = ?", ("UNKNOWN", domain_rows[table].hex)
        )


def test_database_rejects_invalid_uuid(isolated_engine: Engine) -> None:
    with pytest.raises(IntegrityError, match="ck_customers_uuid_id"), isolated_engine.begin() as connection:
        connection.exec_driver_sql(
            "INSERT INTO customers (id, name, email, created_at, updated_at) "
            "VALUES (?, 'Test', 'invalid@example.com', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
            ("g" * 32,),
        )


def test_timestamps_normalize_to_utc(db_session: Session) -> None:
    local_time = datetime(2025, 2, 21, 10, 30, tzinfo=timezone(timedelta(hours=5, minutes=30)))
    customer = Customer(name="Time Test", email="time@example.com", created_at=local_time)
    db_session.add(customer)
    db_session.commit()
    db_session.refresh(customer)
    assert customer.created_at == datetime(2025, 2, 21, 5, tzinfo=UTC)
    assert customer.created_at.tzinfo is UTC
    with pytest.raises(StatementError, match="Timestamps must include a timezone"):
        customer.updated_at = local_time.replace(tzinfo=None)
        db_session.flush()


def test_monetary_precision(db_session: Session, domain_rows: dict[str, UUID]) -> None:
    records = [
        (Product, "products", "unit_price", 29),
        (Order, "orders", "total_amount", 87),
        (OrderItem, "order_items", "unit_price", 29),
        (OrderItem, "order_items", "subtotal", 87),
        (Payment, "payments", "amount", 87),
        (Refund, "refunds", "amount", 29),
    ]
    db_session.expunge_all()
    for model, table, field, cents in records:
        object_id = domain_rows[table]
        row = db_session.get(model, object_id)
        amount = getattr(row, field)
        assert isinstance(amount, Decimal)
        assert amount == Decimal(cents).scaleb(-2)
        stored = db_session.connection().exec_driver_sql(
            f"SELECT {field}, typeof({field}) FROM {table} WHERE id = ?", (object_id.hex,)
        ).one()
        assert stored == (cents, "integer")

    product = db_session.get(Product, domain_rows["products"])
    maximum = Decimal("92233720368547758.07")
    with localcontext() as context:
        context.prec = 6
        product.unit_price = maximum
        db_session.commit()
        db_session.refresh(product)
        assert product.unit_price == maximum


@pytest.mark.parametrize(
    ("value", "message"),
    [(0.29, "Money must be a Decimal"), (Decimal("0.001"), "whole cents"),
     (Decimal("NaN"), "finite"), (Decimal("92233720368547758.08"), "64-bit range")],
)
def test_invalid_money_is_rejected(db_session: Session, value: Decimal | float, message: str) -> None:
    db_session.add(Product(sku="SKU-INVALID", name="Invalid money", unit_price=value))
    with pytest.raises(StatementError, match=message):
        db_session.flush()


def test_database_rejects_fractional_cents(isolated_engine: Engine, domain_rows: dict[str, UUID]) -> None:
    with (
        pytest.raises(IntegrityError, match="ck_products_non_negative_unit_price"),
        isolated_engine.begin() as connection,
    ):
        connection.exec_driver_sql(
            "UPDATE products SET unit_price = ? WHERE id = ?", (29.5, domain_rows["products"].hex)
        )


def test_alembic_migration_upgrade_and_downgrade(database_url: str) -> None:
    config = _migration_config(database_url)
    engine = create_db_engine(database_url)
    schema = {
        "customers", "products", "orders", "order_items", "warehouses", "inventories",
        "payments", "refunds", "replacements", "replacement_allocations", "alembic_version",
        "policy_documents", "policy_chunks", "agent_executions", "agent_approval_requests",
        "execution_audit_events", "verification_records", "app_users", "user_customer_scopes",
    }
    try:
        assert inspect(engine).get_table_names() == []
        command.upgrade(config, "head")
        assert set(inspect(engine).get_table_names()) == schema
        with create_session_factory(engine).begin() as session:
            customer = Customer(name="Migration", email="migration@example.com")
            session.add(Order(customer=customer, order_number="ORD-MIGRATION"))

        command.downgrade(config, "base")
        assert inspect(engine).get_table_names() == ["alembic_version"]
        with engine.connect() as connection:
            assert connection.scalar(text("SELECT COUNT(*) FROM alembic_version")) == 0

        command.upgrade(config, "head")
        assert set(inspect(engine).get_table_names()) == schema
        command.check(config)
    finally:
        engine.dispose()


def test_database_readiness_endpoint(isolated_engine: Engine, database_url: str) -> None:
    application = create_app(Settings(DATABASE_URL=database_url))
    with TestClient(application) as client:
        response = client.get("/health/ready")
        assert response.status_code == 200
        assert response.json() == {"status": "ready", "database": "connected"}
        assert client.get("/health").status_code == 200


def test_readiness_fails_on_unusable_sqlite_file(tmp_path: Path) -> None:
    corrupt_file = tmp_path / "corrupt.db"
    corrupt_file.write_text("invalid SQLite file", encoding="utf-8")
    application = create_app(Settings(DATABASE_URL=f"sqlite:///{corrupt_file.as_posix()}"))
    with TestClient(application) as client:
        response = client.get("/health/ready")
        assert response.status_code == 503
        assert response.json() == {"status": "unhealthy", "database": "disconnected"}
        assert client.get("/health").status_code == 200


def test_readiness_recovers_after_database_directory_becomes_available(tmp_path: Path) -> None:
    blocker = tmp_path / "database"
    blocker.touch()
    database_file = blocker / "test.db"
    database_url = f"sqlite:///{database_file.as_posix()}"
    application = create_app(Settings(DATABASE_URL=database_url))
    with TestClient(application) as client:
        assert client.get("/health/ready").status_code == 503
        blocker.unlink()
        assert client.get("/health/ready").status_code == 503
        assert not database_file.exists(), "Readiness must not create a SQLite database."
        command.upgrade(_migration_config(database_url), "head")
        assert client.get("/health/ready").status_code == 200


def test_readiness_when_database_is_unconfigured() -> None:
    with TestClient(create_app(Settings(DATABASE_URL=None))) as client:
        response = client.get("/health/ready")
        assert response.status_code == 503
        assert response.json() == {"status": "unhealthy", "database": "unconfigured"}


def test_readiness_does_not_create_missing_database_or_parent_directory(tmp_path: Path) -> None:
    database_file = tmp_path / "not-created" / "database.db"
    application = create_app(Settings(DATABASE_URL=f"sqlite:///{database_file.as_posix()}"))
    with TestClient(application) as client:
        response = client.get("/health/ready")
    assert response.status_code == 503
    assert response.json() == {"status": "unhealthy", "database": "disconnected"}
    assert not database_file.exists()
    assert not database_file.parent.exists()


def test_request_session_commits_explicitly_and_rolls_back_uncommitted_changes(
    database_url: str, db_session: Session
) -> None:
    application = create_app(Settings(DATABASE_URL=database_url))

    @application.post("/test-transaction/{outcome}")
    def write_customer(outcome: str, session: Annotated[Session, Depends(get_db)]) -> dict[str, str]:
        customer = Customer(name="Test Customer", email=f"{outcome}@example.com")
        session.add(customer)
        session.flush()
        if outcome == "error":
            raise HTTPException(status_code=409, detail="Test conflict")
        if outcome == "commit":
            session.commit()
        return {"outcome": outcome}

    with TestClient(application) as client:
        assert client.post("/test-transaction/error").status_code == 409
        assert client.post("/test-transaction/uncommitted").status_code == 200
        assert client.post("/test-transaction/commit").status_code == 200

    assert list(db_session.scalars(select(Customer.email))) == ["commit@example.com"]
