from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from backend.app.auth.dependencies import current_user
from backend.app.db.session import get_db
from backend.app.models import AppUser, PolicyDocument
from backend.app.policy.search import PolicySearchInput, policy_search

router = APIRouter(prefix="/api/v1/policy", tags=["Policy"])


@router.get("/readiness")
def readiness(request: Request, user: Annotated[AppUser, Depends(current_user)],
              session: Annotated[Session, Depends(get_db)]) -> dict:
    provider = request.app.state.embedding_provider
    count = session.scalar(select(PolicyDocument.id).where(PolicyDocument.active.is_(True)).limit(1))
    configured = provider is not None and count is not None
    return {"status": "ready" if configured else "unavailable", "retrieval_mode": request.app.state.settings.EXECUTION_MODE.lower()}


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
