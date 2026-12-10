import json
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.models import PolicyChunk, PolicyDocument
from backend.app.policy.documents import PolicyValidationError, chunk_policy, parse_policy
from backend.app.policy.embeddings import EmbeddingProvider, validate_vectors


class PolicyVersionConflict(ValueError):
    pass


class EmbeddingSpaceConflict(ValueError):
    """Refuse to overwrite persisted vectors from another provider or encoding."""


def ingest_directory(session: Session, directory: str | Path, provider: EmbeddingProvider,
                     *, chunk_size: int = 900, overlap: int = 120) -> dict[str, int]:
    root = Path(directory)
    if not root.is_dir():
        raise PolicyValidationError("Policy document directory does not exist.")
    stats = {"documents": 0, "chunks": 0, "unchanged": 0, "updated": 0, "reembedded": 0}
    for path in sorted(item for item in root.rglob("*") if item.is_file()):
        if path.suffix.lower() not in {".md", ".txt"}:
            continue
        parsed = parse_policy(path)
        meta = parsed.metadata
        existing = session.scalar(select(PolicyDocument).where(
            PolicyDocument.policy_identifier == meta.policy_identifier,
            PolicyDocument.version == meta.version,
        ))
        chunks = chunk_policy(parsed, chunk_size, overlap)
        if existing:
            if existing.content_hash == parsed.content_hash:
                prior_ids = [row.chunk_identifier for row in sorted(existing.chunks, key=lambda item: item.ordinal)]
                next_ids = [chunk.identifier for chunk in chunks]
                same_vectors = True
                for row in existing.chunks:
                    try:
                        same_vectors = (same_vectors and row.embedding_model == provider.identity
                                        and len(json.loads(row.embedding_json)) == provider.dimension)
                    except (TypeError, json.JSONDecodeError):
                        same_vectors = False
                active_changed = existing.active != meta.active
                if active_changed:
                    existing.active = meta.active
                    stats["updated"] += 1
                if prior_ids == next_ids and same_vectors:
                    if not active_changed:
                        stats["unchanged"] += 1
                    continue
                prior_space = existing.embedding_model
                if prior_space != provider.identity and not (
                    provider.provider_id == "openai" and prior_space == provider.model
                ):
                    raise EmbeddingSpaceConflict(
                        "Existing policy embeddings belong to another provider or encoding; use a separate database and index."
                    )
                vectors = []
                for offset in range(0, len(chunks), 64):
                    batch = chunks[offset:offset + 64]
                    embed_documents = getattr(provider, "embed_documents", provider.embed)
                    vectors.extend(validate_vectors(embed_documents([chunk.text for chunk in batch]),
                                                    provider.dimension, len(batch)))
                for row in list(existing.chunks):
                    session.delete(row)
                existing.embedding_model = provider.identity
                existing.title = meta.title
                existing.source = path.name
                existing.effective_date = meta.effective_date
                existing.category = meta.category
                session.flush()
                session.add_all([
                    PolicyChunk(
                        document_id=existing.id, chunk_identifier=chunk.identifier, ordinal=chunk.ordinal,
                        section_identifier=chunk.section_identifier, section_title=chunk.section_title,
                        text=chunk.text, embedding_json=json.dumps(vector, separators=(",", ":")),
                        embedding_model=provider.identity,
                    ) for chunk, vector in zip(chunks, vectors)
                ])
                session.flush()
                stats["chunks"] += len(chunks)
                stats["reembedded"] += 1
                continue
            raise PolicyVersionConflict(
                f"{meta.policy_identifier} version {meta.version} already exists with different content; increment the version."
            )
        vectors = []
        for offset in range(0, len(chunks), 64):
            batch = chunks[offset:offset + 64]
            embed_documents = getattr(provider, "embed_documents", provider.embed)
            vectors.extend(validate_vectors(embed_documents([chunk.text for chunk in batch]),
                                            provider.dimension, len(batch)))
        document = PolicyDocument(
            policy_identifier=meta.policy_identifier, title=meta.title, version=meta.version,
            source=path.name, effective_date=meta.effective_date, active=meta.active,
            category=meta.category, content_hash=parsed.content_hash, embedding_model=provider.identity,
        )
        session.add(document)
        session.flush()
        session.add_all([
            PolicyChunk(
                document_id=document.id, chunk_identifier=chunk.identifier, ordinal=chunk.ordinal,
                section_identifier=chunk.section_identifier, section_title=chunk.section_title,
                text=chunk.text, embedding_json=json.dumps(vector, separators=(",", ":")),
                embedding_model=provider.identity,
            ) for chunk, vector in zip(chunks, vectors)
        ])
        session.flush()
        stats["chunks"] += len(chunks)
        stats["documents"] += 1
    return stats
