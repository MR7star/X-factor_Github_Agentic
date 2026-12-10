from hashlib import sha256
import math
import re
from typing import Protocol

from openai import APIError, APITimeoutError, OpenAI


class EmbeddingError(RuntimeError):
    pass


class EmbeddingProvider(Protocol):
    model: str
    dimension: int

    def embed(self, texts: list[str]) -> list[list[float]]: ...


def validate_vectors(vectors: list[list[float]], expected: int, count: int) -> list[list[float]]:
    if len(vectors) != count:
        raise EmbeddingError("Embedding provider returned an invalid number of vectors.")
    checked = []
    for vector in vectors:
        if len(vector) != expected or not vector or any(not math.isfinite(float(x)) for x in vector):
            raise EmbeddingError("Embedding provider returned an invalid vector dimension or value.")
        if not any(float(x) != 0.0 for x in vector):
            raise EmbeddingError("Embedding provider returned a zero vector.")
        checked.append([float(x) for x in vector])
    return checked


class FakeEmbeddingProvider:
    """Stable token-hash vectors for offline demos and tests only."""

    model = "fake-hash-v1"
    dimension = 384

    def embed(self, texts: list[str]) -> list[list[float]]:
        vectors = []
        for text in texts:
            vector = [0.0] * self.dimension
            tokens = re.findall(r"[a-z0-9]+", text.lower())
            for token in tokens:
                digest = sha256(token.encode()).digest()
                index = int.from_bytes(digest[:4], "little") % self.dimension
                sign = 1.0 if digest[4] & 1 else -1.0
                vector[index] += sign
            norm = math.sqrt(sum(value * value for value in vector))
            if norm:
                vector = [value / norm for value in vector]
            vectors.append(vector)
        return validate_vectors(vectors, self.dimension, len(texts))


class OpenAIEmbeddingProvider:
    batch_size = 64

    def __init__(self, api_key: str, model: str, *, client: OpenAI | None = None) -> None:
        dimensions = {
            "text-embedding-3-small": 1536,
            "text-embedding-3-large": 3072,
            "text-embedding-ada-002": 1536,
        }
        if model not in dimensions:
            raise EmbeddingError("The configured OpenAI embedding model has no supported dimension mapping.")
        self.model = model
        self.dimension = dimensions[model]
        self._client = client or OpenAI(api_key=api_key, max_retries=0, timeout=30.0)

    def embed(self, texts: list[str]) -> list[list[float]]:
        vectors = []
        try:
            for offset in range(0, len(texts), self.batch_size):
                batch = texts[offset:offset + self.batch_size]
                response = self._client.embeddings.create(model=self.model, input=batch)
                ordered = sorted(response.data, key=lambda item: item.index)
                vectors.extend([list(item.embedding) for item in ordered])
        except (APIError, APITimeoutError) as exc:
            raise EmbeddingError("The embedding provider request failed.") from exc
        return validate_vectors(vectors, self.dimension, len(texts))
