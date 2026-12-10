"""Central failure taxonomy and bounded retry helpers for agent decisions."""

import asyncio
from dataclasses import dataclass
from enum import StrEnum
import random
from time import monotonic
from typing import Awaitable, Callable, TypeVar

from backend.app.agent.contracts import AgentError
from backend.app.agent.provider import ProviderError

T = TypeVar("T")


class FailureCategory(StrEnum):
    TRANSIENT_INFRASTRUCTURE = "TRANSIENT_INFRASTRUCTURE"
    PROVIDER_TIMEOUT = "PROVIDER_TIMEOUT"
    DATABASE_CONTENTION = "DATABASE_CONTENTION"
    INVALID_TOOL_ARGUMENTS = "INVALID_TOOL_ARGUMENTS"
    BUSINESS_RULE_VIOLATION = "BUSINESS_RULE_VIOLATION"
    INSUFFICIENT_INVENTORY = "INSUFFICIENT_INVENTORY"
    INSUFFICIENT_REFUNDABLE_BALANCE = "INSUFFICIENT_REFUNDABLE_BALANCE"
    MISSING_POLICY_EVIDENCE = "MISSING_POLICY_EVIDENCE"
    AUTHORIZATION_FAILURE = "AUTHORIZATION_FAILURE"
    APPROVAL_REQUIREMENT = "APPROVAL_REQUIREMENT"
    PERMANENT_FAILURE = "PERMANENT_FAILURE"
    UNKNOWN_OPERATION_OUTCOME = "UNKNOWN_OPERATION_OUTCOME"


class RecoveryAction(StrEnum):
    RETRY = "RETRY"
    REPLAN = "REPLAN"
    CLARIFY = "CLARIFY"
    REQUEST_APPROVAL = "REQUEST_APPROVAL"
    RECONCILE = "RECONCILE"
    ESCALATE = "ESCALATE"
    STOP = "STOP"


@dataclass(frozen=True)
class FailureClassification:
    category: FailureCategory
    action: RecoveryAction
    retryable: bool
    safe_reason: str


_CODES: dict[str, FailureClassification] = {
    "PROVIDER_TIMEOUT": FailureClassification(FailureCategory.PROVIDER_TIMEOUT, RecoveryAction.RETRY, True, "Provider timed out."),
    "GEMINI_RATE_LIMITED": FailureClassification(FailureCategory.TRANSIENT_INFRASTRUCTURE, RecoveryAction.RETRY, True, "Gemini is temporarily rate limited."),
    "GEMINI_UNAVAILABLE": FailureClassification(FailureCategory.TRANSIENT_INFRASTRUCTURE, RecoveryAction.RETRY, True, "Gemini is temporarily unavailable."),
    "GEMINI_NOT_CONFIGURED": FailureClassification(FailureCategory.PERMANENT_FAILURE, RecoveryAction.ESCALATE, False, "Gemini credentials are not configured."),
    "GEMINI_AUTH_ERROR": FailureClassification(FailureCategory.PERMANENT_FAILURE, RecoveryAction.ESCALATE, False, "Gemini credentials or permissions were rejected."),
    "GEMINI_MODEL_UNAVAILABLE": FailureClassification(FailureCategory.PERMANENT_FAILURE, RecoveryAction.ESCALATE, False, "The configured Gemini model is unavailable."),
    "GEMINI_QUOTA_EXHAUSTED": FailureClassification(FailureCategory.PERMANENT_FAILURE, RecoveryAction.ESCALATE, False, "Gemini quota is exhausted."),
    "GEMINI_INVALID_REQUEST": FailureClassification(FailureCategory.PERMANENT_FAILURE, RecoveryAction.ESCALATE, False, "Gemini rejected the request."),
    "GEMINI_SAFETY_BLOCKED": FailureClassification(FailureCategory.PERMANENT_FAILURE, RecoveryAction.ESCALATE, False, "Gemini blocked the request."),
    "DATABASE_BUSY": FailureClassification(FailureCategory.DATABASE_CONTENTION, RecoveryAction.RETRY, True, "Database is temporarily busy."),
    "TRANSIENT_INFRASTRUCTURE": FailureClassification(FailureCategory.TRANSIENT_INFRASTRUCTURE, RecoveryAction.RETRY, True, "A temporary dependency failed."),
    "INVALID_ARGUMENTS": FailureClassification(FailureCategory.INVALID_TOOL_ARGUMENTS, RecoveryAction.STOP, False, "Tool arguments are invalid."),
    "UNKNOWN_TOOL": FailureClassification(FailureCategory.INVALID_TOOL_ARGUMENTS, RecoveryAction.STOP, False, "Tool is outside the permitted catalog."),
    "INVALID_INPUT": FailureClassification(FailureCategory.INVALID_TOOL_ARGUMENTS, RecoveryAction.STOP, False, "Tool input is invalid."),
    "OUT_OF_STOCK": FailureClassification(FailureCategory.INSUFFICIENT_INVENTORY, RecoveryAction.REPLAN, False, "Requested inventory is unavailable."),
    "INSUFFICIENT_INVENTORY": FailureClassification(FailureCategory.INSUFFICIENT_INVENTORY, RecoveryAction.REPLAN, False, "Requested inventory is unavailable."),
    "INSUFFICIENT_STOCK": FailureClassification(FailureCategory.INSUFFICIENT_INVENTORY, RecoveryAction.REPLAN, False, "Requested inventory is unavailable."),
    "REFUND_EXCEEDS_BALANCE": FailureClassification(FailureCategory.INSUFFICIENT_REFUNDABLE_BALANCE, RecoveryAction.CLARIFY, False, "Requested amount exceeds the remaining balance."),
    "POLICY_EVIDENCE_REQUIRED": FailureClassification(FailureCategory.MISSING_POLICY_EVIDENCE, RecoveryAction.REPLAN, False, "Search for the applicable active policy."),
    "POLICY_UNAVAILABLE": FailureClassification(FailureCategory.MISSING_POLICY_EVIDENCE, RecoveryAction.ESCALATE, False, "Required policy evidence is unavailable."),
    "POLICY_CONFLICT": FailureClassification(FailureCategory.BUSINESS_RULE_VIOLATION, RecoveryAction.ESCALATE, False, "Active policy versions conflict."),
    "ACCESS_DENIED": FailureClassification(FailureCategory.AUTHORIZATION_FAILURE, RecoveryAction.STOP, False, "The resource is not authorized."),
    "APPROVAL_REQUIRED": FailureClassification(FailureCategory.APPROVAL_REQUIREMENT, RecoveryAction.REQUEST_APPROVAL, False, "Exact trusted approval is required."),
    "REPEATED_UNSUCCESSFUL_ACTION": FailureClassification(FailureCategory.PERMANENT_FAILURE, RecoveryAction.STOP, False, "Repeated unsuccessful action was blocked."),
    "ORDER_NOT_ELIGIBLE": FailureClassification(FailureCategory.BUSINESS_RULE_VIOLATION, RecoveryAction.REPLAN, False, "Order does not meet the required status."),
    "REPLACEMENT_QUANTITY_EXCEEDED": FailureClassification(FailureCategory.BUSINESS_RULE_VIOLATION, RecoveryAction.CLARIFY, False, "Requested quantity exceeds eligibility."),
    "PAYMENT_NOT_REFUNDABLE": FailureClassification(FailureCategory.BUSINESS_RULE_VIOLATION, RecoveryAction.ESCALATE, False, "Payment state is not refundable."),
    "UNKNOWN_OPERATION_OUTCOME": FailureClassification(FailureCategory.UNKNOWN_OPERATION_OUTCOME, RecoveryAction.RECONCILE, False, "Mutation outcome must be reconciled before retry."),
    "PROVIDER_ERROR": FailureClassification(FailureCategory.PERMANENT_FAILURE, RecoveryAction.ESCALATE, False, "Provider failed without a retryable classification."),
}


def classify_failure(value: str | AgentError | ProviderError | Exception) -> FailureClassification:
    if isinstance(value, AgentError):
        code = value.code
    elif isinstance(value, ProviderError):
        code = value.code
    elif isinstance(value, str):
        code = value
    elif isinstance(value, TimeoutError):
        code = "PROVIDER_TIMEOUT"
    else:
        code = str(getattr(value, "code", "UNKNOWN"))
    return _CODES.get(code, FailureClassification(
        FailureCategory.PERMANENT_FAILURE, RecoveryAction.ESCALATE, False,
        "Failure could not be safely classified for automatic retry.",
    ))


@dataclass(frozen=True)
class RetryPolicy:
    max_retries: int
    base_delay_seconds: float
    max_delay_seconds: float
    max_jitter_seconds: float = 0.1

    def delay(self, retry_number: int, jitter_seconds: float) -> float:
        exponential = self.base_delay_seconds * (2 ** max(0, retry_number - 1))
        jitter = min(self.max_jitter_seconds, max(0.0, jitter_seconds))
        return min(self.max_delay_seconds, max(0.0, exponential + jitter))


async def retry_async(
    operation: Callable[[], Awaitable[T]], *, policy: RetryPolicy, deadline: float,
    retryable: Callable[[Exception], bool], now: Callable[[], float] = monotonic,
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    jitter: Callable[[], float] = lambda: random.uniform(0.0, 0.1),
    on_retry: Callable[[], None] | None = None,
) -> tuple[T, int]:
    """Run with capped exponential backoff; return value and actual retry count."""
    retries = 0
    while True:
        try:
            return await operation(), retries
        except Exception as exc:
            if retries >= policy.max_retries or not retryable(exc):
                raise
            remaining = deadline - now()
            delay = policy.delay(retries + 1, jitter())
            if remaining <= 0 or delay >= remaining:
                raise TimeoutError("retry deadline elapsed") from exc
            retries += 1
            if on_retry:
                on_retry()
            await sleep(delay)
