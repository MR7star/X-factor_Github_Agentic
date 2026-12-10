"""Explicitly ingest policy files and atomically publish their FAISS index."""

import argparse

from backend.app.core.config import get_settings
from backend.app.db.session import Database
from backend.app.policy.embeddings import FakeEmbeddingProvider, GeminiEmbeddingProvider, OpenAIEmbeddingProvider
from backend.app.policy.index import PolicyVectorIndex
from backend.app.policy.ingestion import ingest_directory


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--provider", choices=("openai", "gemini", "fake"), default="openai")
    parser.add_argument("--rebuild-only", action="store_true", help="Rebuild from stored SQLite embeddings")
    args = parser.parse_args()
    settings = get_settings()
    if args.provider == "fake":
        provider = FakeEmbeddingProvider()
    elif args.provider == "openai":
        secret = settings.OPENAI_API_KEY
        if secret is None or not secret.get_secret_value():
            parser.error("OPENAI_API_KEY is required for the OpenAI provider; fake embeddings are never substituted.")
        provider = OpenAIEmbeddingProvider(secret.get_secret_value(), settings.OPENAI_EMBEDDING_MODEL)
    else:
        secret = settings.GEMINI_API_KEY
        if secret is None or not secret.get_secret_value().strip():
            parser.error("GEMINI_API_KEY is required for the Gemini provider; credentials are never substituted.")
        provider = GeminiEmbeddingProvider(secret.get_secret_value().strip(), settings.GEMINI_EMBEDDING_MODEL,
                                           settings.GEMINI_EMBEDDING_DIMENSION)
    database = Database(settings.DATABASE_URL)
    try:
        if args.rebuild_only:
            with database.session() as session:
                count = PolicyVectorIndex(settings.POLICY_INDEX_DIRECTORY, provider).rebuild(session)
            print(f"Published {count} active chunks for {provider.provider_id}/{provider.model} ({provider.dimension}d).")
        else:
            with database.session() as session, session.begin():
                stats = ingest_directory(
                    session, settings.POLICY_DOCUMENT_DIRECTORY, provider,
                    chunk_size=settings.POLICY_CHUNK_SIZE, overlap=settings.POLICY_CHUNK_OVERLAP,
                )
            # SQLite is the source of truth. A crash here leaves a detectable stale index;
            # rerunning this command rebuilds and atomically publishes the next generation.
            with database.session() as session:
                count = PolicyVectorIndex(settings.POLICY_INDEX_DIRECTORY, provider).rebuild(session)
            print(f"Ingested {stats['documents']} documents / {stats['chunks']} chunks "
                  f"({stats['updated']} active-state updates, {stats['reembedded']} re-embedded, "
                  f"{stats['unchanged']} unchanged). "
                  f"Published {count} active chunks for {provider.provider_id}/{provider.model} ({provider.dimension}d).")
    finally:
        database.dispose()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
