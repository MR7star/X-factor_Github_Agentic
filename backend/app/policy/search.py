from enum import StrEnum
from typing import Annotated

from pydantic import Field, StringConstraints
from sqlalchemy.orm import Session

from backend.app.schemas.common import ToolInput
from backend.app.policy.embeddings import EmbeddingError, EmbeddingProvider
from backend.app.policy.index import PolicyIndexError, PolicyVectorIndex


class PolicyCategory(StrEnum):
    REFUND = "refund"
    REPLACEMENT = "replacement"
    INVENTORY = "inventory"
    RETURNS = "returns"
    PAYMENT_DISPUTES = "payment_disputes"
    APPROVALS = "approvals"
    ESCALATION = "escalation"
    EXCEPTIONS = "exceptions"


class PolicySearchInput(ToolInput):
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=1000)]
    category: PolicyCategory | None = None
    result_count: int = Field(default=5, strict=True, ge=1, le=10)


def policy_search(provider: EmbeddingProvider, root: str, top_k: int, min_score: float):
    index = PolicyVectorIndex(root, provider)

    def search(session: Session, request: PolicySearchInput) -> dict:
        try:
            matches = index.search(session, request.query, top_k=min(top_k, request.result_count),
                                   min_score=min_score, category=request.category.value if request.category else None)
        except (PolicyIndexError, EmbeddingError) as exc:
            return {"retrieval_status": "unavailable", "message": str(exc), "results": []}
        return {
            "retrieval_status": "matched" if matches else "no_match",
            "results": [{
                "policy_identifier": item.policy_identifier, "title": item.title, "version": item.version,
                "section_identifier": item.section_identifier, "section_title": item.section_title,
                "score": round(item.score, 6), "source": item.source, "excerpt": item.text,
                "chunk_identifier": item.chunk_identifier,
            } for item in matches],
        }
    return search
