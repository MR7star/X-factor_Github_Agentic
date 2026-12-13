from dataclasses import dataclass
from datetime import UTC, datetime
from enum import StrEnum
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import shutil
import uuid

import faiss
import numpy as np
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from backend.app.models import PolicyChunk, PolicyDocument
from backend.app.policy.embeddings import EmbeddingError, EmbeddingProvider, validate_vectors


class PolicyIndexStatus(StrEnum):
    READY = "ready"
    UNCONFIGURED = "unconfigured"
    EMPTY = "empty"
    MISSING = "missing"
    CORRUPT = "corrupt"
    STALE = "stale"
    INCOMPATIBLE = "incompatible"


class PolicyIndexError(RuntimeError):
    status = PolicyIndexStatus.CORRUPT


class PolicyIndexMissingError(PolicyIndexError):
    status = PolicyIndexStatus.MISSING


class PolicyIndexStaleError(PolicyIndexError):
    status = PolicyIndexStatus.STALE


class PolicyIndexIncompatibleError(PolicyIndexError):
    status = PolicyIndexStatus.INCOMPATIBLE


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
            if not current.exists():
                raise PolicyIndexMissingError("The policy index is missing; rebuild it.")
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
                raise PolicyIndexIncompatibleError("The policy index uses an incompatible format or embedding model.")
            if manifest["dimension"] != self.provider.dimension or manifest["count"] != len(chunk_ids):
                raise PolicyIndexIncompatibleError("The policy index dimensions or mapping are incompatible.")
            if sha256(index_path.read_bytes()).hexdigest() != manifest["index_sha256"]:
                raise PolicyIndexError("The policy index failed its integrity check.")
            index = faiss.read_index(str(index_path))
            if index.d != self.provider.dimension or index.ntotal != len(chunk_ids):
                raise PolicyIndexError("The policy index contents do not match its manifest.")
        except PolicyIndexError:
            raise
        except FileNotFoundError as exc:
            if not current.exists():
                raise PolicyIndexMissingError("The policy index is missing; rebuild it.") from exc
            raise PolicyIndexError("The policy index is missing metadata or is corrupted; rebuild it.") from exc
        except Exception as exc:
            raise PolicyIndexError("The policy index is missing or corrupted; rebuild it.") from exc
        rows = _active_rows(session, self.provider.identity)
        if manifest["fingerprint"] != _fingerprint(rows) or chunk_ids != [row.chunk_identifier for row in rows]:
            raise PolicyIndexStaleError("The policy index is stale; rebuild it before retrieval.")
        return index, chunk_ids

    def search(self, session: Session, query: str, *, top_k: int, min_score: float,
               category: str | None = None) -> list[RetrievedPolicy]:
        return self._search(session, query, top_k=top_k, min_score=min_score,
                            category=category, diagnostics=False)[0]

    def search_with_diagnostics(self, session: Session, query: str, *, top_k: int, min_score: float,
                                category: str | None = None) -> tuple[list[RetrievedPolicy], dict]:
        """Search once and return bounded, content-free diagnostics from that same embedding call."""
        results, diagnostics = self._search(
            session, query, top_k=top_k, min_score=min_score, category=category, diagnostics=True,
        )
        return results, diagnostics

    def _search(self, session: Session, query: str, *, top_k: int, min_score: float,
                category: str | None, diagnostics: bool) -> tuple[list[RetrievedPolicy], dict]:
        index, chunk_ids = self._load(session)
        if not chunk_ids and not diagnostics:
            return [], {}

        # An empty index is diagnosed without an extra provider call. For a
        # non-empty index the normal retrieval query embedding is reused for
        # both FAISS scoring and its norm diagnostics.
        if chunk_ids:
            embed_query = getattr(self.provider, "embed_queries", self.provider.embed)
            query_vector = validate_vectors(embed_query([query]), self.provider.dimension, 1)
        else:
            query_vector = []
        matrix = np.asarray(query_vector, dtype=np.float32)
        query_norm_before = float(np.linalg.norm(matrix[0])) if len(matrix) else None
        if len(matrix):
            faiss.normalize_L2(matrix)
        query_norm_after = float(np.linalg.norm(matrix[0])) if len(matrix) else None
        if chunk_ids:
            scores, positions = index.search(matrix, len(chunk_ids))
            candidates = [(float(score), int(position))
                          for score, position in zip(scores[0], positions[0]) if position >= 0]
        else:
            candidates = []

        by_id = {}
        if chunk_ids:
            rows = list(session.scalars(
                select(PolicyChunk).join(PolicyDocument).where(
                    PolicyChunk.chunk_identifier.in_(set(chunk_ids)),
                ).options(joinedload(PolicyChunk.document))
            ))
            by_id = {row.chunk_identifier: row for row in rows}

        rejection_counts = {
            "missing_sqlite_record": 0,
            "embedding_metadata_mismatch": 0,
            "inactive_policy": 0,
            "future_effective_date": 0,
            "category_mismatch": 0,
            "below_similarity_threshold": 0,
        }
        raw_candidates = []
        results = []
        eligible = []
        today_utc = datetime.now(UTC).date()
        for score, position in candidates:
            chunk_id = chunk_ids[position]
            row = by_id.get(chunk_id)
            raw_candidates.append({"chunk_identifier": chunk_id, "score": score})
            if row is None:
                rejection_counts["missing_sqlite_record"] += 1
                continue
            rejected = False
            if row.embedding_model != self.provider.identity or row.document.embedding_model != self.provider.identity:
                rejection_counts["embedding_metadata_mismatch"] += 1
                rejected = True
            if not row.document.active:
                rejection_counts["inactive_policy"] += 1
                rejected = True
            if row.document.effective_date > today_utc:
                rejection_counts["future_effective_date"] += 1
                rejected = True
            if category and row.document.category != category.lower():
                rejection_counts["category_mismatch"] += 1
                rejected = True
            if score < min_score:
                rejection_counts["below_similarity_threshold"] += 1
                rejected = True
            if rejected:
                continue
            eligible.append((score, row))

        for score, row in eligible[:max(0, top_k)]:
            doc = row.document
            results.append(RetrievedPolicy(doc.policy_identifier, doc.title, doc.version,
                row.section_identifier, row.section_title, doc.source, row.text, float(score), row.chunk_identifier))
        if not diagnostics:
            return results, {}

        document_norms = []
        for position, chunk_id in enumerate(chunk_ids[:32]):
            row = by_id.get(chunk_id)
            if row is None:
                continue
            try:
                stored = np.asarray(json.loads(row.embedding_json), dtype=np.float32)
                norm_before = float(np.linalg.norm(stored))
            except (TypeError, ValueError, json.JSONDecodeError):
                norm_before = None
            try:
                normalized = np.asarray(index.reconstruct(position), dtype=np.float32)
                norm_after = float(np.linalg.norm(normalized))
            except Exception:
                norm_after = None
            document_norms.append({
                "chunk_identifier": chunk_id,
                "before_normalization": norm_before,
                "after_normalization": norm_after,
            })
        diagnostics_result = {
            "embedding_provider": self.provider.provider_id,
            "embedding_model": self.provider.model,
            "embedding_identity": self.provider.identity,
            "embedding_dimensions": self.provider.dimension,
            "document_task_type": getattr(self.provider, "document_task_type", None),
            "query_task_type": getattr(self.provider, "query_task_type", None),
            "persisted_policy_document_count": session.scalar(select(func.count()).select_from(PolicyDocument)),
            "persisted_policy_chunk_count": session.scalar(select(func.count()).select_from(PolicyChunk)),
            "active_policy_document_count": session.scalar(select(func.count()).select_from(PolicyDocument).where(
                PolicyDocument.active.is_(True),
            )),
            "inactive_policy_document_count": session.scalar(select(func.count()).select_from(PolicyDocument).where(
                PolicyDocument.active.is_(False),
            )),
            "future_effective_policy_document_count": session.scalar(
                select(func.count()).select_from(PolicyDocument).where(
                    PolicyDocument.effective_date > today_utc,
                )
            ),
            "document_embedding_metadata_mismatch_count": session.scalar(
                select(func.count()).select_from(PolicyDocument).where(
                    PolicyDocument.embedding_model != self.provider.identity,
                )
            ),
            "chunk_embedding_metadata_mismatch_count": session.scalar(
                select(func.count()).select_from(PolicyChunk).where(
                    PolicyChunk.embedding_model != self.provider.identity,
                )
            ),
            "eligible_index_chunk_count": len(chunk_ids),
            "indexed_policy_identifier_count": len({
                row.document.policy_identifier for row in by_id.values()
            }),
            "indexed_policy_version_count": len({
                (row.document.policy_identifier, row.document.version) for row in by_id.values()
            }),
            "faiss_index_vector_count": int(index.ntotal),
            "faiss_index_dimensions": int(index.d),
            "vector_id_mapping_count": len(chunk_ids),
            "document_vector_norms": document_norms,
            "document_norms_truncated": max(0, len(chunk_ids) - len(document_norms)),
            "query_vector_norm_before_normalization": query_norm_before,
            "query_vector_norm_after_normalization": query_norm_after,
            "query_embedding_generated": bool(len(matrix)),
            "configured_top_k": top_k,
            "configured_similarity_threshold": min_score,
            "category_filter": category,
            "raw_candidate_count": len(candidates),
            "raw_candidates": raw_candidates[:32],
            "raw_candidates_truncated": max(0, len(raw_candidates) - 32),
            "candidates_rejected_by_filter": rejection_counts,
            "final_retrieved_match_count": len(results),
        }
        return results, diagnostics_result
