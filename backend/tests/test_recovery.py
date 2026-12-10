from pathlib import Path
import asyncio
import json
from time import monotonic
from uuid import uuid4

from alembic import command
from alembic.config import Config
import pytest
from sqlalchemy import inspect

from backend.app.agent.contracts import ExecutionStatus, TrustedCustomerContext
from backend.app.agent.persistence import InvalidCheckpoint, checkpoint_payload, restore_checkpoint
from backend.app.agent.provider import ProviderError
from backend.app.agent.recovery import (
    FailureCategory, RecoveryAction, RetryPolicy, classify_failure, retry_async,
)
from backend.app.agent.state import initialize_state
from backend.app.db.session import create_db_engine


def test_failure_classification_does_not_retry_business_or_auth_failures():
    timeout = classify_failure(ProviderError("PROVIDER_TIMEOUT"))
    stock = classify_failure("OUT_OF_STOCK")
    auth = classify_failure("ACCESS_DENIED")
    assert timeout.retryable and timeout.action is RecoveryAction.RETRY
    assert stock.category is FailureCategory.INSUFFICIENT_INVENTORY and not stock.retryable
    assert auth.category is FailureCategory.AUTHORIZATION_FAILURE and not auth.retryable


def test_retry_policy_uses_capped_backoff_and_preserves_attempt_limit():
    attempts = 0
    sleeps = []

    async def operation():
        nonlocal attempts
        attempts += 1
        if attempts < 3:
            raise ProviderError("PROVIDER_TIMEOUT")
        return "recovered"

    async def sleep(delay):
        sleeps.append(delay)

    result, retries = asyncio.run(retry_async(
        operation, policy=RetryPolicy(2, 0.1, 0.25), deadline=monotonic() + 10,
        retryable=lambda error: classify_failure(error).retryable, sleep=sleep, jitter=lambda: 0,
    ))
    assert result == "recovered" and retries == 2 and attempts == 3
    assert sleeps == [0.1, 0.2]


def test_checkpoint_round_trip_and_rejects_wrong_version():
    execution_id = uuid4()
    state = initialize_state("Check order", TrustedCustomerContext(customer_id=uuid4()), 30)
    state["execution_id"] = execution_id
    payload = checkpoint_payload(state)
    restored = restore_checkpoint(
        json.dumps(payload), execution_id=execution_id, timeout_seconds=10,
    )
    assert restored["execution_id"] == execution_id
    assert restored["iterations"] == restored["tool_calls"] == 0
    payload["version"] = 999
    with pytest.raises(InvalidCheckpoint):
        restore_checkpoint(json.dumps(payload), execution_id=execution_id, timeout_seconds=10)


def test_stage_six_migration_upgrade_downgrade_and_reupgrade(tmp_path: Path):
    url = f"sqlite:///{(tmp_path / 'migrate.db').as_posix()}"
    config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    config.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
    command.upgrade(config, "head")
    engine = create_db_engine(url)
    try:
        assert {"agent_executions", "agent_approval_requests"} <= set(inspect(engine).get_table_names())
        command.downgrade(config, "c46dad864ec1")
        assert not ({"agent_executions", "agent_approval_requests"} & set(inspect(engine).get_table_names()))
        command.upgrade(config, "head")
        assert {"agent_executions", "agent_approval_requests"} <= set(inspect(engine).get_table_names())
    finally:
        engine.dispose()
