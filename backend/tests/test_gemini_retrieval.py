from datetime import UTC, datetime, timedelta
from hashlib import sha256
import json
from pathlib import Path
from types import SimpleNamespace

from alembic import command
from alembic.config import Config
import pytest

from backend.app.db.session import Database
from backend.app.models import PolicyChunk, PolicyDocument
from backend.app.policy.index import PolicyVectorIndex
from backend.gemini_smoke import require_synthetic_retrieval


class FixedVectorProvider:
    provider_id = "test"
    model = "fixed-3d-v1"
    dimension = 3
    identity = "test:fixed-3d-v1:3"

    def __init__(self):
        self.values = {
            "relevant": [3.0, 4.0, 0.0],
            "irrelevant": [0.0, 0.0, 7.0],
            "different_category": [3.0, 0.0, 4.0],
            "query": [6.0, 8.0, 0.0],
        }
        self.document_requests = []
        self.query_requests = []

    def embed(self, texts):
        return self.embed_documents(texts)

    def embed_documents(self, texts):
        self.document_requests.extend(texts)
        return [self.values[text] for text in texts]

    def embed_queries(self, texts):
        self.query_requests.extend(texts)
        return [self.values[text] for text in texts]


@pytest.fixture
def retrieval_database(tmp_path: Path):
    database_path = tmp_path / "retrieval.db"
    url = f"sqlite:///{database_path.as_posix()}"
    project_root = Path(__file__).resolve().parents[2]
    config = Config(str(project_root / "alembic.ini"))
    config.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
    command.upgrade(config, "head")
    database = Database(url)
    try:
        yield database
    finally:
        database.dispose()


def _add_chunk(session, provider, *, policy_id: str, text: str, vector: list[float], category="returns",
               effective_date=None):
    document = PolicyDocument(
        policy_identifier=policy_id, title=policy_id, version="1", source="synthetic-test.md",
        effective_date=effective_date or datetime.now(UTC).date(), active=True, category=category,
        content_hash=sha256(text.encode()).hexdigest(), embedding_model=provider.identity,
    )
    session.add(document)
    session.flush()
    chunk_id = sha256(policy_id.encode()).hexdigest()
    session.add(PolicyChunk(
        document_id=document.id, chunk_identifier=chunk_id, ordinal=0,
        section_identifier="1", section_title=policy_id, text=text,
        embedding_json=json.dumps(vector), embedding_model=provider.identity,
    ))
    return chunk_id


def test_faiss_cosine_mapping_normalization_threshold_and_metadata_diagnostics(
    retrieval_database, tmp_path: Path,
):
    provider = FixedVectorProvider()
    index = PolicyVectorIndex(tmp_path / "index", provider)
    with retrieval_database.session() as session, session.begin():
        relevant_id = _add_chunk(session, provider, policy_id="RELEVANT", text="relevant",
                                 vector=provider.values["relevant"])
        irrelevant_id = _add_chunk(session, provider, policy_id="IRRELEVANT", text="irrelevant",
                                   vector=provider.values["irrelevant"])
        other_category_id = _add_chunk(
            session, provider, policy_id="OTHER-CATEGORY", text="different_category",
            vector=provider.values["different_category"], category="inventory",
        )

    with retrieval_database.session() as session:
        assert index.rebuild(session) == 3
    with retrieval_database.session() as session:
        results, diagnostics = index.search_with_diagnostics(
            session, "query", top_k=5, min_score=0.15, category="returns",
        )

    assert [item.policy_identifier for item in results] == ["RELEVANT"]
    assert results[0].chunk_identifier == relevant_id
    assert diagnostics["embedding_provider"] == provider.provider_id
    assert diagnostics["embedding_model"] == provider.model
    assert diagnostics["embedding_dimensions"] == 3
    assert diagnostics["faiss_index_vector_count"] == diagnostics["vector_id_mapping_count"] == 3
    assert diagnostics["faiss_index_dimensions"] == 3
    assert diagnostics["indexed_policy_identifier_count"] == 3
    assert diagnostics["indexed_policy_version_count"] == 3
    assert diagnostics["query_vector_norm_before_normalization"] == pytest.approx(10.0)
    assert diagnostics["query_embedding_generated"] is True
    assert diagnostics["query_vector_norm_after_normalization"] == pytest.approx(1.0)
    norms_by_id = {item["chunk_identifier"]: item for item in diagnostics["document_vector_norms"]}
    assert norms_by_id[relevant_id]["before_normalization"] == pytest.approx(5.0)
    assert norms_by_id[relevant_id]["after_normalization"] == pytest.approx(1.0)

    raw_scores = {item["chunk_identifier"]: item["score"] for item in diagnostics["raw_candidates"]}
    query = provider.values["query"]
    for chunk_id, document_vector in (
        (relevant_id, provider.values["relevant"]),
        (irrelevant_id, provider.values["irrelevant"]),
        (other_category_id, provider.values["different_category"]),
    ):
        dot = sum(left * right for left, right in zip(query, document_vector, strict=True))
        cosine = dot / (
            sum(value * value for value in query) ** 0.5
            * sum(value * value for value in document_vector) ** 0.5
        )
        assert raw_scores[chunk_id] == pytest.approx(cosine, abs=1e-6)
    rejected = diagnostics["candidates_rejected_by_filter"]
    assert rejected["below_similarity_threshold"] == 1
    assert rejected["category_mismatch"] == 1
    assert diagnostics["final_retrieved_match_count"] == 1
    assert provider.query_requests == ["query"]


def test_empty_index_and_future_effective_policy_are_diagnosed_without_retrieval_results(
    retrieval_database, tmp_path: Path,
):
    provider = FixedVectorProvider()
    empty_index = PolicyVectorIndex(tmp_path / "empty", provider)
    with retrieval_database.session() as session:
        assert empty_index.rebuild(session) == 0
        matches, diagnostics = empty_index.search_with_diagnostics(
            session, "query", top_k=5, min_score=0.15,
        )
    assert matches == []
    assert diagnostics["persisted_policy_document_count"] == 0
    assert diagnostics["persisted_policy_chunk_count"] == 0
    assert diagnostics["faiss_index_vector_count"] == 0
    assert diagnostics["raw_candidate_count"] == 0
    assert diagnostics["query_embedding_generated"] is False
    assert diagnostics["query_vector_norm_before_normalization"] is None
    assert diagnostics["query_vector_norm_after_normalization"] is None
    assert provider.query_requests == []

    future_provider = FixedVectorProvider()
    future_index = PolicyVectorIndex(tmp_path / "future", future_provider)
    with retrieval_database.session() as session, session.begin():
        _add_chunk(session, future_provider, policy_id="FUTURE", text="relevant",
                   vector=future_provider.values["relevant"],
                   effective_date=datetime.now(UTC).date() + timedelta(days=1))
    with retrieval_database.session() as session:
        assert future_index.rebuild(session) == 0
        matches, future_diagnostics = future_index.search_with_diagnostics(
            session, "query", top_k=5, min_score=0.15,
        )
    assert matches == []
    assert future_diagnostics["persisted_policy_document_count"] == 1
    assert future_diagnostics["persisted_policy_chunk_count"] == 1
    assert future_diagnostics["future_effective_policy_document_count"] == 1
    assert future_diagnostics["eligible_index_chunk_count"] == 0


def test_smoke_retrieval_failure_prints_bounded_sanitized_diagnostics(capsys):
    diagnostics = {
        "embedding_provider": "gemini", "embedding_model": "gemini-embedding-001",
        "embedding_dimensions": 768, "raw_candidates": [], "final_retrieved_match_count": 0,
    }
    with pytest.raises(RuntimeError, match="diagnostics were printed"):
        require_synthetic_retrieval([], diagnostics, reasoning_calls=3, embedding_inputs=2)
    output = capsys.readouterr().out
    assert '"faiss_index_vector_count":' not in output
    assert '"reasoning_calls_used": 3' in output
    assert '"embedding_inputs_used": 2' in output
    assert '"failure_reason": "no_policy_chunks_survived_index_and_search_filters"' in output
    assert "full_embedding" not in output
