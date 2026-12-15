from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from backend.app.api.schemas.runtime import (
    ConfigurationStatus,
    ConnectivityStatus,
    ExecutionMode,
    PolicyReadinessResponse,
    ProviderIdentity,
)
from backend.app.auth.dependencies import current_user
from backend.app.db.session import get_db
from backend.app.models import AppUser, PolicyDocument
from backend.app.policy.index import PolicyIndexStatus
from backend.app.policy.search import PolicySearchInput, policy_search

router = APIRouter(prefix="/api/v1/policy", tags=["Policy"])


@router.get("/readiness")
def readiness(request: Request, user: Annotated[AppUser, Depends(current_user)],
              session: Annotated[Session, Depends(get_db)]) -> PolicyReadinessResponse:
    settings = request.app.state.settings
    provider = request.app.state.embedding_provider
    mode = ExecutionMode(settings.EXECUTION_MODE)
    if mode is ExecutionMode.DEMO:
        provider_id = ProviderIdentity(getattr(provider, "provider_id", ProviderIdentity.FAKE))
        model = getattr(provider, "model", "unknown")
        configuration = ConfigurationStatus.CONFIGURED
        connectivity = ConnectivityStatus.NOT_APPLICABLE
    else:
        provider_id = ProviderIdentity(settings.EMBEDDING_PROVIDER)
        model = (
            settings.OPENAI_EMBEDDING_MODEL if settings.EMBEDDING_PROVIDER == "openai"
            else settings.GEMINI_EMBEDDING_MODEL
        )
        key = settings.OPENAI_API_KEY if settings.EMBEDDING_PROVIDER == "openai" else settings.GEMINI_API_KEY
        configuration = (
            ConfigurationStatus.CONFIGURED
            if provider is not None and key and key.get_secret_value().strip()
            else ConfigurationStatus.MISSING
        )
        connectivity = ConnectivityStatus.UNKNOWN

    if provider is not None:
        dimension = provider.dimension
    elif mode is ExecutionMode.LIVE and settings.EMBEDDING_PROVIDER == "gemini":
        dimension = settings.GEMINI_EMBEDDING_DIMENSION
    elif mode is ExecutionMode.LIVE:
        dimension = {
            "text-embedding-3-small": 1536,
            "text-embedding-3-large": 3072,
            "text-embedding-ada-002": 1536,
        }.get(settings.OPENAI_EMBEDDING_MODEL)
    else:
        dimension = None

    index_status = request.app.state.policy_index_availability.inspect(
        session, settings.POLICY_INDEX_DIRECTORY, provider,
    )
    index_ready = index_status is PolicyIndexStatus.READY
    return PolicyReadinessResponse(
        status="ready" if index_ready else "unavailable",
        retrieval_mode=mode.value.lower(),
        index_status=index_status,
        index_ready=index_ready,
        embedding_provider=provider_id,
        embedding_model=model,
        embedding_dimension=dimension,
        embedding_configuration=configuration,
        embedding_connectivity=connectivity,
    )


@router.get("/documents")
def list_documents(user: Annotated[AppUser, Depends(current_user)], session: Annotated[Session, Depends(get_db)]) -> list[dict]:
    rows = session.scalars(select(PolicyDocument).where(PolicyDocument.active.is_(True)).order_by(
        PolicyDocument.policy_identifier, PolicyDocument.version.desc())).all()
    return [{"id": row.id, "policy_identifier": row.policy_identifier, "title": row.title,
             "version": row.version, "source": row.source, "effective_date": row.effective_date,
             "category": row.category} for row in rows]


@router.get("/documents/{document_id}")
def get_document(document_id: UUID, user: Annotated[AppUser, Depends(current_user)],
                 session: Annotated[Session, Depends(get_db)]) -> dict:
    row = session.scalar(select(PolicyDocument).where(PolicyDocument.id == document_id,
        PolicyDocument.active.is_(True)).options(selectinload(PolicyDocument.chunks)))
    if row is None:
        raise HTTPException(404, "Policy document was not found.")
    return {"policy_identifier": row.policy_identifier, "title": row.title, "version": row.version,
            "source": row.source, "effective_date": row.effective_date, "category": row.category,
            "sections": [{"section_identifier": c.section_identifier, "section_title": c.section_title,
                          "text": c.text} for c in row.chunks]}


@router.post("/search")
def search_policy(body: PolicySearchInput, request: Request, user: Annotated[AppUser, Depends(current_user)],
                  session: Annotated[Session, Depends(get_db)]) -> dict:
    provider = request.app.state.embedding_provider
    if provider is None:
        return {"retrieval_status": "unavailable", "results": []}
    settings = request.app.state.settings
    searcher = policy_search(provider, settings.POLICY_INDEX_DIRECTORY, settings.POLICY_RETRIEVAL_TOP_K,
                             settings.POLICY_RETRIEVAL_MIN_SCORE)
    result = searcher(session, body)
    if result.get("retrieval_status") == "unavailable":
        return {"retrieval_status": "unavailable", "results": []}
    return result
