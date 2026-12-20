"""Initialize a fresh DEMO policy index without rebuilding existing data."""

from pathlib import Path

from sqlalchemy import func, select

from backend.app.core.config import get_settings
from backend.app.db.session import Database
from backend.app.models import PolicyDocument
from backend.app.policy.embeddings import FakeEmbeddingProvider
from backend.app.policy.index import PolicyIndexError, PolicyVectorIndex
from backend.app.policy.ingestion import ingest_directory


def initialize_demo_policy(database: Database, document_directory: str, index_directory: str,
                           *, chunk_size: int = 900, overlap: int = 120) -> str:
    """Ingest only into a fresh policy store; validate every subsequent startup."""
    provider = FakeEmbeddingProvider()
    index = PolicyVectorIndex(index_directory, provider)
    with database.session() as session:
        document_count = session.scalar(select(func.count()).select_from(PolicyDocument)) or 0
        index_has_files = index.root.exists() and any(index.root.iterdir())
        if document_count or index_has_files:
            if not document_count or not index_has_files:
                raise RuntimeError("Existing policy data or index is incomplete; inspect and repair it explicitly.")
            try:
                _, chunk_ids = index._load(session)
            except PolicyIndexError as exc:
                raise RuntimeError("Existing policy index failed validation; repair it explicitly.") from exc
            if not chunk_ids:
                raise RuntimeError("Existing policy index is empty; inspect and repair it explicitly.")
            return f"Validated existing DEMO policy index with {len(chunk_ids)} chunks."

    source = Path(document_directory)
    if not source.is_dir():
        raise RuntimeError("DEMO policy document directory is unavailable.")
    with database.session() as session, session.begin():
        stats = ingest_directory(session, source, provider, chunk_size=chunk_size, overlap=overlap)
    if not stats["documents"] or not stats["chunks"]:
        raise RuntimeError("DEMO policy documents did not produce an indexable corpus.")
    with database.session() as session:
        indexed = index.rebuild(session)
        index._load(session)
    return f"Initialized DEMO policy index with {indexed} chunks."


def main() -> None:
    settings = get_settings()
    if settings.EXECUTION_MODE != "DEMO":
        raise RuntimeError("Automatic policy initialization is permitted only in DEMO mode.")
    database = Database(settings.DATABASE_URL)
    try:
        print(initialize_demo_policy(
            database, settings.POLICY_DOCUMENT_DIRECTORY, settings.POLICY_INDEX_DIRECTORY,
            chunk_size=settings.POLICY_CHUNK_SIZE, overlap=settings.POLICY_CHUNK_OVERLAP,
        ))
    finally:
        database.dispose()


if __name__ == "__main__":
    main()
