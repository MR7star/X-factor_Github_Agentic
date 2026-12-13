from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal, localcontext
from pathlib import Path
from threading import Barrier
from uuid import uuid4

from alembic import command
from alembic.config import Config
import pytest
from sqlalchemy import Engine, func, inspect, select
from sqlalchemy.orm import Session, sessionmaker

from backend.app.db.session import create_db_engine, create_session_factory
from backend.app.models import (
    Customer, Inventory, Order, OrderItem, OrderStatus, Payment, PaymentStatus,
    Product, Refund, RefundStatus, Replacement, ReplacementAllocation, Warehouse,
)
from backend.app.schemas.common import ErrorCode
from backend.app.schemas.enterprise import ChangeInventoryInput
from backend.app.tools import (
    TOOL_REGISTRY, check_inventory, get_customer_details, get_customer_orders,
    get_order_details, get_order_payments, get_order_status, get_payment_details,
    get_refundable_amount, process_refund, process_replacement, release_inventory,
    reserve_inventory,
)
from backend.seed_demo import seed_demo


@pytest.fixture()
def database_url(tmp_path: Path) -> str:
    return f"sqlite:///{(tmp_path / 'test_tools.db').as_posix()}"


def migration_config(database_url: str) -> Config:
    config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    config.set_main_option("sqlalchemy.url", database_url.replace("%", "%%"))
    return config


@pytest.fixture()
def demo_engine(database_url: str) -> Iterator[Engine]:
    command.upgrade(migration_config(database_url), "head")
    engine = create_db_engine(database_url)
    try:
        with create_session_factory(engine)() as session:
            assert seed_demo(session) == 22
        yield engine
    finally:
        engine.dispose()


@pytest.fixture()
def session(demo_engine: Engine) -> Iterator[Session]:
    with create_session_factory(demo_engine)() as database_session:
        yield database_session


def refund_request(amount: str, *, scenario: str = "REFUND", key: str = "refund-test") -> dict:
    return {
        "payment_reference": f"DEMO-PAY-{scenario}",
        "amount": amount,
        "reason": "Fictional refund",
        "idempotency_key": key,
    }


def replacement_request(session: Session, scenario: str = "REPLACE", *, quantity: int = 1) -> dict:
    order_number = f"DEMO-ORDER-{scenario}"
    order = get_order_details({"order_number": order_number}, session=session)
    assert order.success
    return {
        "order_number": order_number,
        "order_item_id": order.data.items[0].order_item_id,
        "quantity": quantity,
        "idempotency_key": "replacement-test",
    }


def test_customer_and_order_tools(session: Session) -> None:
    customer = get_customer_details({"email": "river@example.test"}, session=session)
    assert customer.success
    assert customer.data.name == "River Example"
    assert {"phone", "email"}.isdisjoint(customer.data.model_dump())
    orders = get_customer_orders({"customer_id": str(customer.data.customer_id)}, session=session)
    assert orders.success
    assert {order.order_number for order in orders.data.orders} == {"DEMO-ORDER-OOS", "DEMO-ORDER-REPLACE"}

    lookup = {"order_number": "DEMO-ORDER-REPLACE"}
    details = get_order_details(lookup, session=session)
    assert details.success
    assert details.data.customer_id == customer.data.customer_id
    assert details.data.total_amount == Decimal("79.80")
    item = details.data.items[0]
    assert (item.sku, item.quantity, item.unit_price, item.subtotal) == (
        "DEMO-HEADSET", 4, Decimal("19.95"), Decimal("79.80")
    )
    status = get_order_status({"order_id": str(details.data.order_id)}, session=session)
    assert status.success
    assert status.data.status is OrderStatus.DELIVERED
    assert status.data.created_at.utcoffset().total_seconds() == 0


@pytest.mark.parametrize(
    ("tool_name", "payload", "code"),
    [
        ("get_customer_details", {"email": "unknown@example.test"}, ErrorCode.CUSTOMER_NOT_FOUND),
        ("get_customer_orders", {"customer_id": uuid4()}, ErrorCode.CUSTOMER_NOT_FOUND),
        ("get_order_details", {"order_number": "DEMO-ORDER-MISSING"}, ErrorCode.ORDER_NOT_FOUND),
        ("get_order_status", {"order_id": "invalid"}, ErrorCode.INVALID_INPUT),
        ("get_order_payments", {"order_number": "DEMO-ORDER-MISSING"}, ErrorCode.ORDER_NOT_FOUND),
        ("get_payment_details", {"payment_reference": "DEMO-PAY-MISSING"}, ErrorCode.PAYMENT_NOT_FOUND),
        ("check_inventory", {"sku": "MISSING"}, ErrorCode.PRODUCT_NOT_FOUND),
        ("check_inventory", {"sku": "DEMO-HEADSET", "warehouse_id": uuid4()}, ErrorCode.WAREHOUSE_NOT_FOUND),
    ],
)
def test_missing_or_invalid_identifiers(session: Session, tool_name: str, payload: dict, code: ErrorCode) -> None:
    failure = TOOL_REGISTRY[tool_name](payload, session=session)
    assert not failure.success
    assert failure.error.code is code
    assert failure.error.message
    assert failure.error.retryable is False
    assert not session.in_transaction()


def test_inventory_reserve_and_release_across_warehouses(session: Session) -> None:
    lookup = {"sku": "DEMO-HEADSET"}
    start = check_inventory(lookup, session=session)
    assert start.success
    assert sorted(row.quantity_available for row in start.data.warehouses) == [3, 4]
    warehouse_id = start.data.warehouses[0].warehouse_id
    local = check_inventory({"product_id": start.data.product_id, "warehouse_id": warehouse_id}, session=session)
    assert local.success and len(local.data.warehouses) == 1
    assert local.data.total_available == start.data.warehouses[0].quantity_available

    reserved = reserve_inventory({**lookup, "quantity": 5}, session=session)
    assert reserved.success and len(reserved.data.allocations) == 2
    remaining = check_inventory(lookup, session=session)
    assert remaining.success
    assert (remaining.data.total_available, remaining.data.total_reserved) == (2, 5)

    released = release_inventory({**lookup, "quantity": 5}, session=session)
    assert released.success and released.data.action == "released"
    assert check_inventory(lookup, session=session) == start


def test_insufficient_stock_changes_nothing(session: Session) -> None:
    lookup = {"sku": "DEMO-HEADSET"}
    before = check_inventory(lookup, session=session)
    reserved = reserve_inventory({**lookup, "quantity": 8}, session=session)
    released = release_inventory({**lookup, "quantity": 1}, session=session)
    assert not reserved.success and reserved.error.code is ErrorCode.INSUFFICIENT_STOCK
    assert not released.success and released.error.code is ErrorCode.INSUFFICIENT_RESERVED_STOCK
    assert check_inventory(lookup, session=session) == before


@pytest.mark.parametrize("quantity", [0, -1, True, 2.0, "2", 2**63])
def test_invalid_stock_quantities_are_rejected(session: Session, quantity: object) -> None:
    lookup = {"sku": "DEMO-HEADSET"}
    invalid = reserve_inventory({**lookup, "quantity": quantity}, session=session)
    assert not invalid.success and invalid.error.code is ErrorCode.INVALID_INPUT


def test_registry_validates_inputs_and_serializes_responses(session: Session) -> None:
    assert len(TOOL_REGISTRY) == 12
    for name, tool in TOOL_REGISTRY.items():
        assert tool.name == name and tool.description and callable(tool.implementation)
        assert tool.input_schema.model_json_schema()["type"] == "object"
        assert len(tool.output_schema.json_schema()["oneOf"]) == 2

    tool = TOOL_REGISTRY["get_order_status"]
    success = tool.implementation({"order_number": "DEMO-ORDER-REPLACE"}, session=session)
    failure = tool({"order_number": "DEMO-ORDER-REPLACE", "order_id": str(uuid4())}, session=session)
    assert success.success and not failure.success
    for result in (success, failure):
        assert tool.output_schema.validate_json(result.model_dump_json()) == result

    forged = ChangeInventoryInput.model_construct(sku="DEMO-HEADSET", quantity=-1)
    result = reserve_inventory(forged, session=session)
    assert not result.success and result.error.code is ErrorCode.INVALID_INPUT


def test_payment_lookup_and_full_refund(session: Session) -> None:
    original = get_order_payments({"order_number": "DEMO-ORDER-REFUND"}, session=session)
    assert original.success and len(original.data.payments) == 1
    payment = original.data.payments[0]
    result = process_refund(refund_request("39.90"), session=session)
    assert result.success
    assert result.data.simulated and result.data.status is RefundStatus.PROCESSED
    assert result.data.order_id == original.data.order_id
    assert result.data.amount == payment.amount == Decimal("39.90")
    fetched = get_payment_details({"payment_id": str(payment.payment_id)}, session=session)
    assert fetched.success and fetched.data.status is PaymentStatus.REFUNDED
    remaining = get_refundable_amount({"payment_id": payment.payment_id}, session=session)
    assert remaining.success and remaining.data.refundable_amount == Decimal("0.00")


def test_partial_refunds_reservations_and_refundable_limits(session: Session) -> None:
    lookup = {"payment_reference": "DEMO-PAY-PARTIAL"}
    payment = get_payment_details(lookup, session=session)
    assert payment.success
    with session.begin():
        for status, amount in [(RefundStatus.PENDING, "1.10"), (RefundStatus.APPROVED, "0.20"),
                               (RefundStatus.FAILED, "10.00"), (RefundStatus.REJECTED, "10.00")]:
            session.add(Refund(payment_id=payment.data.payment_id, amount=Decimal(amount),
                               status=status, refund_reference=f"LEGACY-{status}", reason="Fictional"))

    before = get_refundable_amount(lookup, session=session)
    assert before.success and before.data.reserved_refunds == Decimal("1.30")
    assert before.data.refundable_amount == Decimal("28.70")

    partial = process_refund(refund_request("7.35", scenario="PARTIAL"), session=session)
    assert partial.success and partial.data.amount == Decimal("7.35")
    after = get_refundable_amount(lookup, session=session)
    assert after.success and after.data.status is PaymentStatus.PARTIALLY_REFUNDED
    assert after.data.refundable_amount == Decimal("21.35")
    excessive = process_refund(refund_request("21.36", scenario="PARTIAL", key="excess"), session=session)
    assert not excessive.success and excessive.error.code is ErrorCode.REFUND_EXCEEDS_BALANCE
    assert get_refundable_amount(lookup, session=session) == after


@pytest.mark.parametrize("amount", [0, "-0.01", 1.75, "0.001", "NaN", "Infinity", "not-money", "92233720368547758.08"])
def test_invalid_refund_amounts(session: Session, amount: object) -> None:
    result = process_refund({**refund_request("1.00"), "amount": amount}, session=session)
    assert not result.success and result.error.code is ErrorCode.INVALID_INPUT


def test_non_captured_payment_cannot_be_refunded(session: Session) -> None:
    with session.begin():
        payment = session.scalar(select(Payment).where(Payment.payment_reference == "DEMO-PAY-REFUND"))
        payment.status = PaymentStatus.AUTHORIZED
    result = process_refund(refund_request("1.00"), session=session)
    assert not result.success and result.error.code is ErrorCode.PAYMENT_NOT_REFUNDABLE
    balance = get_refundable_amount({"payment_reference": "DEMO-PAY-REFUND"}, session=session)
    assert balance.success and balance.data.refundable_amount == Decimal("0.00")


def test_refunds_use_exact_cents_under_low_decimal_precision(session: Session) -> None:
    with session.begin():
        payment = session.scalar(select(Payment).where(Payment.payment_reference == "DEMO-PAY-REFUND"))
        payment.amount = Decimal("92233720368547758.07")
    amount = "92233720368547758.06"
    with localcontext() as context:
        context.prec = 4
        result = process_refund(refund_request(amount), session=session)
        assert result.success and result.data.amount == Decimal(amount)
        balance = get_refundable_amount({"payment_reference": "DEMO-PAY-REFUND"}, session=session)
        assert balance.success and balance.data.refundable_amount == Decimal("0.01")
    with session.begin():
        amount_type = session.connection().exec_driver_sql(
            "SELECT amount, typeof(amount) FROM refunds WHERE idempotency_key = 'refund-test'"
        ).one()
        assert amount_type == (9223372036854775806, "integer")


def test_decimal_partial_refunds_replay_and_one_cent_boundary(session: Session) -> None:
    with session.begin():
        payment = session.scalar(select(Payment).where(Payment.payment_reference == "DEMO-PAY-REFUND"))
        payment.amount = Decimal("0.30")
    first_request = refund_request("0.10", key="precision-first")
    first = process_refund(first_request, session=session)
    replay = process_refund(first_request, session=session)
    assert first.success and replay.success and replay.data.replayed
    assert first.data.operation_id == replay.data.operation_id
    lookup = {"payment_reference": "DEMO-PAY-REFUND"}
    remaining = get_refundable_amount(lookup, session=session)
    assert remaining.data.refundable_amount == Decimal("0.20")
    assert remaining.data.model_dump(mode="json")["refundable_amount"] == "0.20"
    excessive = process_refund(refund_request("0.21", key="precision-excess"), session=session)
    assert not excessive.success and excessive.error.code is ErrorCode.REFUND_EXCEEDS_BALANCE
    final = process_refund(refund_request("0.20", key="precision-final"), session=session)
    assert final.success
    assert get_refundable_amount(lookup, session=session).data.refundable_amount == Decimal("0.00")


def test_refund_replay_survives_separate_sessions_and_conflicting_payloads(demo_engine: Engine) -> None:
    factory = create_session_factory(demo_engine)
    payload = refund_request("39.90")
    with factory() as session:
        first = process_refund(payload, session=session)
        assert first.success
    with factory() as session:
        replay = process_refund({**payload, "amount": "39.900"}, session=session)
        assert replay.success and replay.data.replayed
        assert replay.data.operation_id == first.data.operation_id
        for changes in ({"amount": "39.89"}, {"reason": "Different"}, {"payment_reference": "DEMO-PAY-PARTIAL"}):
            conflict = process_refund({**payload, **changes}, session=session)
            assert not conflict.success and conflict.error.code is ErrorCode.IDEMPOTENCY_CONFLICT
        with session.begin():
            assert session.scalar(select(func.count()).select_from(Refund)) == 1


def test_replacement_reserves_across_warehouses_and_replays(session: Session) -> None:
    request = replacement_request(session, quantity=4)
    replacement = process_replacement(request, session=session)
    assert replacement.success and replacement.data.status == "reserved"
    assert len(replacement.data.allocations) == 2
    assert sum(row.quantity for row in replacement.data.allocations) == 4
    replay = process_replacement(request, session=session)
    assert replay.success and replay.data.replayed
    assert replay.data.operation_id == replacement.data.operation_id
    assert replay.data.allocations == replacement.data.allocations
    conflict = process_replacement({**request, "quantity": 3}, session=session)
    assert not conflict.success and conflict.error.code is ErrorCode.IDEMPOTENCY_CONFLICT
    released = release_inventory({"sku": "DEMO-HEADSET", "quantity": 1}, session=session)
    assert not released.success and released.error.code is ErrorCode.INSUFFICIENT_RESERVED_STOCK
    with session.begin():
        assert session.scalar(select(func.count()).select_from(Replacement)) == 1
        assert session.scalar(select(func.count()).select_from(ReplacementAllocation)) == 2


def test_replacement_validates_eligibility_and_purchased_total(session: Session) -> None:
    request = replacement_request(session, quantity=3)
    wrong_order = process_replacement({**request, "order_number": "DEMO-ORDER-REFUND"}, session=session)
    assert not wrong_order.success and wrong_order.error.code is ErrorCode.ORDER_ITEM_NOT_FOUND
    first = process_replacement(request, session=session)
    assert first.success
    second = process_replacement({**request, "quantity": 2, "idempotency_key": "second"}, session=session)
    assert not second.success and second.error.code is ErrorCode.REPLACEMENT_QUANTITY_EXCEEDED

    with session.begin():
        order = session.scalar(select(Order).where(Order.order_number == "DEMO-ORDER-REPLACE"))
        order.status = OrderStatus.CANCELLED
    cancelled = process_replacement({**request, "quantity": 1, "idempotency_key": "cancelled"}, session=session)
    assert not cancelled.success and cancelled.error.code is ErrorCode.ORDER_NOT_ELIGIBLE


def test_replacement_out_of_stock_leaves_no_record(session: Session) -> None:
    request = replacement_request(session, "OOS")
    result = process_replacement(request, session=session)
    assert not result.success and result.error.code is ErrorCode.OUT_OF_STOCK
    with session.begin():
        assert session.scalar(select(func.count()).select_from(Replacement)) == 0


@pytest.mark.parametrize("tool_name", ["reserve_inventory", "process_refund", "process_replacement"])
def test_mutation_rolls_back_after_database_error(session: Session, demo_engine: Engine, tool_name: str) -> None:
    items = {"sku": "DEMO-HEADSET"}
    before_stock = check_inventory(items, session=session)
    lookup = {"payment_reference": "DEMO-PAY-REFUND"}
    before_payment = get_payment_details(lookup, session=session)
    if tool_name == "reserve_inventory":
        payload = {**items, "quantity": 5}
        # Abort once one row has changed inside the current transaction.
        trigger = (
            "UPDATE OF quantity_available ON inventories "
            "WHEN EXISTS (SELECT 1 FROM inventories WHERE quantity_reserved > 0)"
        )
    elif tool_name == "process_refund":
        payload = refund_request("39.90")
        trigger = "INSERT ON refunds"
    else:
        payload = replacement_request(session, quantity=4)
        trigger = "INSERT ON replacement_allocations"

    with demo_engine.begin() as connection:
        connection.exec_driver_sql(
            f"CREATE TRIGGER force_tool_failure BEFORE {trigger} "
            "BEGIN SELECT RAISE(ABORT, 'private database detail'); END"
        )
    error = TOOL_REGISTRY[tool_name](payload, session=session)
    assert not error.success and error.error.code is ErrorCode.DATABASE_ERROR
    assert "private database detail" not in error.model_dump_json()
    assert check_inventory(items, session=session) == before_stock
    assert get_payment_details(lookup, session=session) == before_payment
    with session.begin():
        assert session.scalar(select(func.count()).select_from(Refund)) == 0
        assert session.scalar(select(func.count()).select_from(Replacement)) == 0


def _race(factory: sessionmaker[Session], tool_name: str, payloads: tuple[dict, dict]) -> tuple:
    start = Barrier(2)

    def run(payload: dict):
        with factory() as session:
            start.wait(timeout=10)
            return TOOL_REGISTRY[tool_name](payload, session=session)

    with ThreadPoolExecutor(max_workers=2) as pool:
        return tuple(pool.map(run, payloads))


def test_concurrent_stock_reservations_cannot_oversell(demo_engine: Engine, session: Session) -> None:
    payload = {"sku": "DEMO-HEADSET", "quantity": 5}
    results = _race(create_session_factory(demo_engine), "reserve_inventory", (payload, payload))
    assert sum(result.success for result in results) == 1
    assert [result.error.code for result in results if not result.success] == [ErrorCode.INSUFFICIENT_STOCK]
    stock = check_inventory({"sku": "DEMO-HEADSET"}, session=session)
    assert stock.success and (stock.data.total_available, stock.data.total_reserved) == (2, 5)


def test_writer_contention_returns_retryable_error(
    demo_engine: Engine, database_url: str, session: Session
) -> None:
    impatient_engine = create_db_engine(f"{database_url}?timeout=0.05")
    try:
        with demo_engine.begin() as writer:
            writer.exec_driver_sql("UPDATE inventories SET id = id WHERE 0")
            with create_session_factory(impatient_engine)() as contender:
                result = reserve_inventory({"sku": "DEMO-HEADSET", "quantity": 1}, session=contender)
                assert not result.success and result.error.code is ErrorCode.DATABASE_BUSY
                assert result.error.retryable
        stock = check_inventory({"sku": "DEMO-HEADSET"}, session=session)
        assert stock.success and stock.data.total_reserved == 0
    finally:
        impatient_engine.dispose()


@pytest.mark.parametrize("same_key", [False, True])
def test_concurrent_refunds_respect_balance_and_duplicate_keys(
    demo_engine: Engine, session: Session, same_key: bool
) -> None:
    first = refund_request("30.00")
    second = first if same_key else {**first, "idempotency_key": "other-key"}
    results = _race(create_session_factory(demo_engine), "process_refund", (first, second))
    if same_key:
        assert all(result.success for result in results)
        assert results[0].data.operation_id == results[1].data.operation_id
        assert sum(result.data.replayed for result in results) == 1
    else:
        assert sum(result.success for result in results) == 1
        assert [result.error.code for result in results if not result.success] == [ErrorCode.REFUND_EXCEEDS_BALANCE]
    with session.begin():
        assert session.scalar(select(func.count()).select_from(Refund)) == 1


def test_concurrent_replacements_respect_purchased_quantity(demo_engine: Engine, session: Session) -> None:
    first = replacement_request(session, quantity=3)
    second = {**first, "idempotency_key": "second"}
    results = _race(create_session_factory(demo_engine), "process_replacement", (first, second))
    assert sum(result.success for result in results) == 1
    assert [result.error.code for result in results if not result.success] == [ErrorCode.REPLACEMENT_QUANTITY_EXCEEDED]
    stock = check_inventory({"sku": "DEMO-HEADSET"}, session=session)
    assert stock.success and stock.data.total_reserved == 3


def test_seed_is_idempotent_after_tool_operations(session: Session) -> None:
    replacement = process_replacement(replacement_request(session, quantity=4), session=session)
    assert replacement.success
    refund = process_refund(refund_request("39.90"), session=session)
    assert refund.success
    assert seed_demo(session) == seed_demo(session) == 0
    with session.begin():
        for model, expected in ((Customer, 2), (Product, 2), (Warehouse, 2), (Inventory, 4),
                                (Order, 4), (OrderItem, 4), (Payment, 4), (Refund, 1), (Replacement, 1)):
            assert session.scalar(select(func.count()).select_from(model)) == expected
    stock = check_inventory({"sku": "DEMO-HEADSET"}, session=session)
    assert stock.success and stock.data.total_reserved == 4


def test_stage3_migration_round_trip_preserves_stage2_data(database_url: str) -> None:
    config = migration_config(database_url)
    command.upgrade(config, "21e8719ba39b")
    engine = create_db_engine(database_url)
    try:
        factory = create_session_factory(engine)
        with factory() as session:
            assert seed_demo(session) == 22
        legacy_id = uuid4().hex
        with engine.begin() as connection:
            connection.exec_driver_sql(
                "INSERT INTO refunds (id, payment_id, amount, status, refund_reference, reason, created_at) "
                "SELECT ?, id, 100, 'PENDING', 'LEGACY-REFUND', 'Fictional', CURRENT_TIMESTAMP "
                "FROM payments WHERE payment_reference = 'DEMO-PAY-PARTIAL'",
                (legacy_id,),
            )
        command.upgrade(config, "head")
        assert {"replacements", "replacement_allocations"}.issubset(inspect(engine).get_table_names())
        with factory() as session:
            replacement = process_replacement(replacement_request(session, quantity=4), session=session)
            assert replacement.success
            refund = process_refund(refund_request("39.90"), session=session)
            assert refund.success
        command.downgrade(config, "21e8719ba39b")
        assert "replacements" not in inspect(engine).get_table_names()
        with engine.connect() as connection:
            assert connection.exec_driver_sql("SELECT COUNT(*) FROM refunds").scalar_one() == 2
            assert connection.exec_driver_sql("SELECT SUM(quantity_reserved) FROM inventories").scalar_one() == 0
        command.upgrade(config, "head")
        with engine.connect() as connection:
            assert connection.exec_driver_sql("SELECT id FROM refunds WHERE refund_reference = 'LEGACY-REFUND'").scalar_one() == legacy_id
            assert connection.exec_driver_sql("SELECT COUNT(*) FROM refunds WHERE idempotency_key IS NOT NULL").scalar_one() == 0
        command.check(config)
    finally:
        engine.dispose()
