"""Authenticated, non-secret runtime provider and policy-index information."""

from typing import Annotated

from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from backend.app.auth.dependencies import current_user
from backend.app.api.schemas.runtime import (
    AgentExecutionStatus,
    ConfigurationStatus,
    ConnectivityStatus,
    ExecutionMode,
    ProviderIdentity,
    RuntimeInfoResponse,
)
from backend.app.db.session import get_db
from backend.app.models import AppUser
from backend.app.policy.index import PolicyIndexStatus

router = APIRouter(prefix="/api/v1/runtime", tags=["Runtime"])


@router.get("")
def runtime_info(request: Request, _user: Annotated[AppUser, Depends(current_user)],
                 session: Annotated[Session, Depends(get_db)]) -> RuntimeInfoResponse:
    settings = request.app.state.settings
    reasoning = request.app.state.agent_provider
    embedding = request.app.state.embedding_provider
    mode = ExecutionMode(settings.EXECUTION_MODE)

    if mode is ExecutionMode.DEMO:
        reasoning_provider = ProviderIdentity(getattr(reasoning, "provider_id", ProviderIdentity.UNKNOWN))
        reasoning_model = getattr(reasoning, "model", "unknown")
        embedding_provider = ProviderIdentity(getattr(embedding, "provider_id", ProviderIdentity.UNKNOWN))
        embedding_model = getattr(embedding, "model", "unknown")
        reasoning_configuration = ConfigurationStatus.CONFIGURED
        embedding_configuration = ConfigurationStatus.CONFIGURED
        reasoning_connectivity = ConnectivityStatus.NOT_APPLICABLE
        embedding_connectivity = ConnectivityStatus.NOT_APPLICABLE
        agent_status = AgentExecutionStatus.AVAILABLE
    else:
        reasoning_provider = ProviderIdentity(settings.AI_PROVIDER)
        reasoning_model = getattr(reasoning, "model", "unknown")
        reasoning_key = settings.OPENAI_API_KEY if settings.AI_PROVIDER == "openai" else settings.GEMINI_API_KEY
        reasoning_configured = bool(reasoning_key and reasoning_key.get_secret_value().strip())
        reasoning_configuration = (
            ConfigurationStatus.CONFIGURED if reasoning_configured else ConfigurationStatus.MISSING
        )
        reasoning_connectivity = ConnectivityStatus.UNKNOWN
        agent_status = (
            AgentExecutionStatus.CONFIGURED_UNVERIFIED if reasoning_configured
            else AgentExecutionStatus.UNAVAILABLE
        )

        embedding_provider = ProviderIdentity(settings.EMBEDDING_PROVIDER)
        embedding_model = (
            settings.OPENAI_EMBEDDING_MODEL if settings.EMBEDDING_PROVIDER == "openai"
            else settings.GEMINI_EMBEDDING_MODEL
        )
        embedding_key = settings.OPENAI_API_KEY if settings.EMBEDDING_PROVIDER == "openai" else settings.GEMINI_API_KEY
        embedding_configured = bool(embedding_key and embedding_key.get_secret_value().strip())
        embedding_configuration = (
            ConfigurationStatus.CONFIGURED if embedding_configured else ConfigurationStatus.MISSING
        )
        embedding_connectivity = ConnectivityStatus.UNKNOWN

    if embedding is not None:
        embedding_dimension = embedding.dimension
    elif mode is ExecutionMode.LIVE and settings.EMBEDDING_PROVIDER == "gemini":
        embedding_dimension = settings.GEMINI_EMBEDDING_DIMENSION
    elif mode is ExecutionMode.LIVE:
        embedding_dimension = {
            "text-embedding-3-small": 1536,
            "text-embedding-3-large": 3072,
            "text-embedding-ada-002": 1536,
        }.get(settings.OPENAI_EMBEDDING_MODEL)
    else:
        embedding_dimension = None

    status: PolicyIndexStatus = request.app.state.policy_index_availability.inspect(
        session, settings.POLICY_INDEX_DIRECTORY, embedding,
    )
    return RuntimeInfoResponse(
        application_version=settings.APP_VERSION,
        execution_mode=mode,
        agent_execution_status=agent_status,
        reasoning_provider=reasoning_provider,
        reasoning_model=reasoning_model,
        reasoning_configuration=reasoning_configuration,
        reasoning_connectivity=reasoning_connectivity,
        embedding_provider=embedding_provider,
        embedding_model=embedding_model,
        embedding_dimension=embedding_dimension,
        embedding_configuration=embedding_configuration,
        embedding_connectivity=embedding_connectivity,
        policy_index_status=status,
        policy_index_ready=status is PolicyIndexStatus.READY,
        live_ai=mode is ExecutionMode.LIVE,
    )
