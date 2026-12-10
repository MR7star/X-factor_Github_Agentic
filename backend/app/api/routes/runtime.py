"""Authenticated non-secret runtime provider information."""

from typing import Annotated

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.auth.dependencies import current_user
from backend.app.db.session import get_db
from backend.app.models import AppUser, PolicyDocument
from backend.app.policy.index import PolicyIndexError, PolicyVectorIndex

router = APIRouter(prefix="/api/v1/runtime", tags=["Runtime"])


@router.get("")
def runtime_info(request: Request, _user: Annotated[AppUser, Depends(current_user)],
                 session: Annotated[Session, Depends(get_db)]) -> dict:
    settings = request.app.state.settings
    reasoning = request.app.state.agent_provider
    embedding = request.app.state.embedding_provider
    ready = False
    if embedding is not None:
        has_rows = session.scalar(select(PolicyDocument.id).where(
            PolicyDocument.active.is_(True), PolicyDocument.embedding_model == embedding.identity,
        ).limit(1)) is not None
        if has_rows:
            try:
                PolicyVectorIndex(settings.POLICY_INDEX_DIRECTORY, embedding)._load(session)
                ready = True
            except Exception:
                ready = False
    mode = settings.EXECUTION_MODE
    return {
        "execution_mode": mode,
        "reasoning_provider": getattr(reasoning, "provider_id", "unknown"),
        "reasoning_model": getattr(reasoning, "model", "unknown"),
        "embedding_provider": getattr(embedding, "provider_id", "unconfigured") if embedding else "unconfigured",
        "embedding_model": getattr(embedding, "model", "unconfigured") if embedding else "unconfigured",
        "policy_index_ready": ready,
        "live_ai": mode == "LIVE",
    }
