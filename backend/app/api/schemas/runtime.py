"""Typed non-secret runtime, policy-readiness and dashboard responses."""

from datetime import date, datetime
from enum import StrEnum
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

from backend.app.policy.index import PolicyIndexStatus


class ExecutionMode(StrEnum):
    DEMO = "DEMO"
    LIVE = "LIVE"


class ProviderIdentity(StrEnum):
    DEMO = "demo"
    FAKE = "fake"
    OPENAI = "openai"
    GEMINI = "gemini"
    UNKNOWN = "unknown"


class ConfigurationStatus(StrEnum):
    CONFIGURED = "configured"
    MISSING = "missing"


class ConnectivityStatus(StrEnum):
    NOT_APPLICABLE = "not_applicable"
    UNKNOWN = "unknown"


class AgentExecutionStatus(StrEnum):
    AVAILABLE = "available"
    CONFIGURED_UNVERIFIED = "configured_unverified"
    UNAVAILABLE = "unavailable"


class RuntimeInfoResponse(BaseModel):
    application_version: str
    execution_mode: ExecutionMode
    agent_execution_status: AgentExecutionStatus
    reasoning_provider: ProviderIdentity
    reasoning_model: str
    reasoning_configuration: ConfigurationStatus
    reasoning_connectivity: ConnectivityStatus
    embedding_provider: ProviderIdentity
    embedding_model: str
    embedding_dimension: int | None
    embedding_configuration: ConfigurationStatus
    embedding_connectivity: ConnectivityStatus
    policy_index_status: PolicyIndexStatus
    policy_index_ready: bool
    # Retained for existing consumers. It reports the selected mode only;
    # connectivity and successful live execution are not implied.
    live_ai: bool = Field(deprecated=True)


class PolicyReadinessResponse(BaseModel):
    status: Literal["ready", "unavailable"]
    retrieval_mode: Literal["demo", "live"]
    index_status: PolicyIndexStatus
    index_ready: bool
    embedding_provider: ProviderIdentity
    embedding_model: str
    embedding_dimension: int | None
    embedding_configuration: ConfigurationStatus
    embedding_connectivity: ConnectivityStatus


class DashboardSummaryResponse(BaseModel):
    executions: int = Field(ge=0)
    pending_approvals: int = Field(ge=0)
    orders: int = Field(ge=0)
    payments: int = Field(ge=0)
    refunds: int = Field(ge=0)


class PersistedExecutionStatus(StrEnum):
    """Statuses persisted by the agent execution lifecycle."""

    RUNNING = "RUNNING"
    PAUSED_FOR_APPROVAL = "PAUSED_FOR_APPROVAL"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    NEEDS_CLARIFICATION = "NEEDS_CLARIFICATION"
    REQUIRES_APPROVAL = "REQUIRES_APPROVAL"
    UNRESOLVED = "UNRESOLVED"
    LIMIT_REACHED = "LIMIT_REACHED"
    ESCALATED = "ESCALATED"
    CANCELLED = "CANCELLED"


class VerificationOutcome(StrEnum):
    VERIFIED = "VERIFIED"
    FAILED = "FAILED"
    INCONCLUSIVE = "INCONCLUSIVE"
    NOT_APPLICABLE = "NOT_APPLICABLE"


class ExecutionStatusCount(BaseModel):
    status: PersistedExecutionStatus
    count: int = Field(ge=0)


class VerificationOutcomeCount(BaseModel):
    status: VerificationOutcome
    count: int = Field(ge=0)


class ExecutionActivityBucket(BaseModel):
    date: date
    created_count: int = Field(ge=0)


class RecentExecutionActivity(BaseModel):
    execution_id: UUID
    status: PersistedExecutionStatus
    created_at: datetime
    updated_at: datetime


class DashboardAnalyticsResponse(BaseModel):
    """Role-scoped record counts for a bounded UTC calendar-date window."""

    range_days: Literal[7, 30, 90]
    start_at: datetime
    end_at: datetime
    timezone: Literal["UTC"] = "UTC"
    total_executions: int = Field(ge=0)
    status_distribution: list[ExecutionStatusCount]
    activity: list[ExecutionActivityBucket]
    recent_executions: list[RecentExecutionActivity]
    verification_attempts: int = Field(ge=0)
    verification_outcomes: list[VerificationOutcomeCount]
