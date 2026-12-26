"""Bounded, process-local login throttling for the single-node SQLite deployment."""

from collections import OrderedDict, deque
from hashlib import sha256
from math import ceil
from threading import Lock
from time import monotonic


class LoginRateLimiter:
    def __init__(self, *, max_failures: int = 5, window_seconds: int = 900, max_keys: int = 10_000):
        self.max_failures = max_failures
        self.window_seconds = window_seconds
        self.max_keys = max_keys
        self._failures: OrderedDict[str, deque[float]] = OrderedDict()
        self._lock = Lock()

    @staticmethod
    def key(client_host: str, normalized_email: str) -> str:
        digest = sha256(normalized_email.encode("utf-8")).hexdigest()
        return f"{client_host}:{digest}"

    def retry_after(self, key: str) -> int | None:
        now = monotonic()
        with self._lock:
            attempts = self._prune(key, now)
            if len(attempts) < self.max_failures:
                return None
            return max(1, ceil(self.window_seconds - (now - attempts[0])))

    def failure(self, key: str) -> None:
        now = monotonic()
        with self._lock:
            attempts = self._prune(key, now)
            attempts.append(now)
            self._failures.move_to_end(key)
            self._evict(now)

    def reserve_attempt(self, key: str) -> int | None:
        """Atomically count an attempt, including successful registrations."""
        now = monotonic()
        with self._lock:
            attempts = self._prune(key, now)
            if len(attempts) >= self.max_failures:
                return max(1, ceil(self.window_seconds - (now - attempts[0])))
            attempts.append(now)
            self._evict(now)
            return None

    def success(self, key: str) -> None:
        with self._lock:
            self._failures.pop(key, None)

    def _prune(self, key: str, now: float) -> deque[float]:
        attempts = self._failures.setdefault(key, deque())
        while attempts and now - attempts[0] >= self.window_seconds:
            attempts.popleft()
        if not attempts:
            self._failures.pop(key, None)
            attempts = deque()
            self._failures[key] = attempts
        self._failures.move_to_end(key)
        return attempts

    def _evict(self, now: float) -> None:
        for key in list(self._failures):
            attempts = self._failures[key]
            while attempts and now - attempts[0] >= self.window_seconds:
                attempts.popleft()
            if not attempts:
                del self._failures[key]
        while len(self._failures) > self.max_keys:
            self._failures.popitem(last=False)


login_rate_limiter = LoginRateLimiter()
