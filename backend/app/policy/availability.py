"""Short-lived cache for validated policy-index availability snapshots."""

from threading import Lock
from time import monotonic
from pathlib import Path

from sqlalchemy.orm import Session

from backend.app.policy.embeddings import EmbeddingProvider
from backend.app.policy.index import PolicyIndexError, PolicyIndexStatus, PolicyVectorIndex


class PolicyIndexAvailabilityCache:
    """Reuse full FAISS integrity checks briefly while retrieval keeps validating per search."""

    def __init__(self, *, ttl_seconds: float = 2.0, max_entries: int = 16) -> None:
        if ttl_seconds <= 0 or max_entries < 1:
            raise ValueError("Policy index cache limits must be positive.")
        self.ttl_seconds = ttl_seconds
        self.max_entries = max_entries
        self._lock = Lock()
        self._items: dict[tuple[str, str, str, str, int], tuple[float, PolicyIndexStatus]] = {}

    def invalidate(self) -> None:
        """Clear cached snapshots after a local index or policy change."""
        with self._lock:
            self._items.clear()

    def inspect(
        self,
        session: Session,
        root: str | Path,
        provider: EmbeddingProvider | None,
    ) -> PolicyIndexStatus:
        if provider is None:
            return PolicyIndexStatus.UNCONFIGURED

        key = (str(Path(root).resolve()), provider.provider_id, provider.identity, provider.model, provider.dimension)
        now = monotonic()
        with self._lock:
            cached = self._items.get(key)
            if cached is not None and cached[0] > now:
                return cached[1]

            try:
                _index, chunk_ids = PolicyVectorIndex(root, provider)._load(session)
                status = PolicyIndexStatus.READY if chunk_ids else PolicyIndexStatus.EMPTY
            except PolicyIndexError as exc:
                status = exc.status

            self._items[key] = (now + self.ttl_seconds, status)
            if len(self._items) > self.max_entries:
                oldest = min(self._items, key=lambda item: self._items[item][0])
                self._items.pop(oldest, None)
            return status
