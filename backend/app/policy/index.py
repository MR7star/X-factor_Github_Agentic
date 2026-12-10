from dataclasses import dataclass
from datetime import UTC, datetime
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import shutil
import uuid

import faiss
import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from backend.app.models import PolicyChunk, PolicyDocument
from backend.app.policy.embeddings import EmbeddingError, EmbeddingProvider, validate_vectors


class PolicyIndexError(RuntimeError):
    pass


@dataclass(frozen=True)
class RetrievedPolicy:
    policy_identifier: str
    title: str
    version: str
    section_identifier: str
    section_title: str
    source: str
    text: str
    score: float
    chunk_identifier: str


def _model_key(model: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_.-]", "_", model)[:100]


def _active_rows(session: Session, identity: str):
    return list(session.scalars(
        select(PolicyChunk).join(PolicyDocument).where(
            PolicyDocument.active.is_(True), PolicyChunk.embedding_model == identity,
            PolicyDocument.embedding_model == identity, PolicyDocument.effective_date <= datetime.now(UTC).date(),
        ).options(joinedload(PolicyChunk.document)).order_by(PolicyDocument.policy_identifier,
                                                              PolicyDocument.version, PolicyChunk.ordinal)
    ))


def _fingerprint(rows: list[PolicyChunk]) -> str:
    material = "\n".join(
        f"{row.chunk_identifier}:{row.embedding_model}:{row.document.content_hash}:"
        f"{sha256((row.text + row.embedding_json).encode()).hexdigest()}"
        for row in rows
    )
    return sha256(material.encode()).hexdigest()


class PolicyVectorIndex:
    def __init__(self, root: str | Path, provider: EmbeddingProvider) -> None:
        self.root = Path(root) / _model_key(provider.identity)
        self.provider = provider

    def rebuild(self, session: Session) -> int:
        rows = _active_rows(session, self.provider.identity)
        other_rows = list(session.scalars(
            select(PolicyChunk).join(PolicyDocument).where(
                PolicyDocument.active.is_(True), PolicyChunk.embedding_model != self.provider.identity,
                PolicyDocument.effective_date <= datetime.now(UTC).date(),
            )
        ))
        if other_rows:
            raise PolicyIndexError("Stored policy vectors use another embedding space; use a separate database before rebuilding.")
        if rows:
            vectors = []
            for row in rows:
                try:
                    vector = json.loads(row.embedding_json)
                except (TypeError, json.JSONDecodeError) as exc:
                    raise PolicyIndexError("A stored policy embedding is corrupted.") from exc
                vectors.append(vector)
            vectors = validate_vectors(vectors, self.provider.dimension, len(rows))
            matrix = np.asarray(vectors, dtype=np.float32)
            faiss.normalize_L2(matrix)
            index = faiss.IndexFlatIP(self.provider.dimension)
            index.add(matrix)
        else:
            index = faiss.IndexFlatIP(self.provider.dimension)
        self.root.mkdir(parents=True, exist_ok=True)
        generation = uuid.uuid4().hex
        staging = self.root / f".staging-{generation}"
        final = self.root / f"generation-{generation}"
        staging.mkdir()
        try:
            faiss.write_index(index, str(staging / "vectors.faiss"))
            chunk_ids = [row.chunk_identifier for row in rows]
            (staging / "chunks.json").write_text(json.dumps(chunk_ids), encoding="utf-8")
            manifest = {
                "format": 2, "provider": self.provider.provider_id, "model": self.provider.model,
                "identity": self.provider.identity, "configuration": self.provider.identity,
                "dimension": self.provider.dimension,
                "count": len(rows), "fingerprint": _fingerprint(rows),
                "index_sha256": sha256((staging / "vectors.faiss").read_bytes()).hexdigest(),
            }
            (staging / "manifest.json").write_text(json.dumps(manifest, sort_keys=True), encoding="utf-8")
            os.replace(staging, final)
            pointer_tmp = self.root / f"CURRENT-{generation}.tmp"
            pointer_tmp.write_text(generation, encoding="ascii")
            os.replace(pointer_tmp, self.root / "CURRENT")
        finally:
            if staging.exists():
                shutil.rmtree(staging, ignore_errors=True)
        return len(rows)

    def _load(self, session: Session):
        current = self.root / "CURRENT"
        try:
            generation = current.read_text(encoding="ascii").strip()
            if not re.fullmatch(r"[0-9a-f]{32}", generation):
                raise PolicyIndexError("The policy index pointer is invalid.")
            directory = self.root / f"generation-{generation}"
            manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
            chunk_ids = json.loads((directory / "chunks.json").read_text(encoding="utf-8"))
            index_path = directory / "vectors.faiss"
            legacy_compatible = (
                manifest.get("format") == 1
                and self.provider.provider_id in {"openai", "fake"}
                and manifest.get("model") == self.provider.model
                and manifest.get("dimension") == self.provider.dimension
            )
            current_compatible = (
                manifest.get("format") == 2 and manifest.get("provider") == self.provider.provider_id
                and manifest.get("model") == self.provider.model and manifest.get("identity") == self.provider.identity
                and manifest.get("configuration") == self.provider.identity
            )
            if not (legacy_compatible or current_compatible):
                raise PolicyIndexError("The policy index uses an incompatible format or embedding model.")
            if manifest["dimension"] != self.provider.dimension or manifest["count"] != len(chunk_ids):
                raise PolicyIndexError("The policy index dimensions or mapping are incompatible.")
            if sha256(index_path.read_bytes()).hexdigest() != manifest["index_sha256"]:
                raise PolicyIndexError("The policy index failed its integrity check.")
            index = faiss.read_index(str(index_path))
            if index.d != self.provider.dimension or index.ntotal != len(chunk_ids):
                raise PolicyIndexError("The policy index contents do not match its manifest.")
        except PolicyIndexError:
            raise
        except Exception as exc:
            raise PolicyIndexError("The policy index is missing or corrupted; rebuild it.") from exc
        rows = _active_rows(session, self.provider.identity)
        if manifest["fingerprint"] != _fingerprint(rows) or chunk_ids != [row.chunk_identifier for row in rows]:
            raise PolicyIndexError("The policy index is stale; rebuild it before retrieval.")
        return index, chunk_ids

    def search(self, session: Session, query: str, *, top_k: int, min_score: float,
               category: str | None = None) -> list[RetrievedPolicy]:
        index, chunk_ids = self._load(session)
        if not chunk_ids:
            return []
        embed_query = getattr(self.provider, "embed_queries", self.provider.embed)
        query_vector = validate_vectors(embed_query([query]), self.provider.dimension, 1)
        matrix = np.asarray(query_vector, dtype=np.float32)
        faiss.normalize_L2(matrix)
        scores, positions = index.search(matrix, len(chunk_ids))
        wanted = set(chunk_ids)
        rows = list(session.scalars(
            select(PolicyChunk).join(PolicyDocument).where(
                PolicyDocument.active.is_(True), PolicyDocument.embedding_model == self.provider.identity,
                PolicyDocument.effective_date <= datetime.now(UTC).date(),
                PolicyChunk.chunk_identifier.in_(wanted),
            ).options(joinedload(PolicyChunk.document))
        ))
        by_id = {row.chunk_identifier: row for row in rows}
        results = []
        for score, position in zip(scores[0], positions[0]):
            if position < 0:
                continue
            row = by_id.get(chunk_ids[int(position)])
            if row is None or (category and row.document.category != category.lower()) or float(score) < min_score:
                continue
            doc = row.document
            results.append(RetrievedPolicy(doc.policy_identifier, doc.title, doc.version,
                row.section_identifier, row.section_title, doc.source, row.text, float(score), row.chunk_identifier))
            if len(results) >= top_k:
                break
        return results
