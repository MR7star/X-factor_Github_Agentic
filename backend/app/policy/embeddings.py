from hashlib import sha256
import math
import re
from typing import Protocol

from openai import APIError, APITimeoutError, OpenAI
from google import genai
from google.genai import errors as genai_errors, types
import httpx


class EmbeddingError(RuntimeError):
    pass


class EmbeddingProvider(Protocol):
    provider_id: str
    model: str
    dimension: int
    identity: str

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
    provider_id = "fake"

    @property
    def identity(self) -> str:
        return self.model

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

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return self.embed(texts)

    def embed_queries(self, texts: list[str]) -> list[list[float]]:
        return self.embed(texts)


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
        self.provider_id = "openai"
        # Keeping the legacy model value preserves the existing SQLite embedding identity;
        # the FAISS manifest separately records provider and dimensionality.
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

    @property
    def identity(self) -> str:
        return self.model

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return self.embed(texts)

    def embed_queries(self, texts: list[str]) -> list[list[float]]:
        return self.embed(texts)


class GeminiEmbeddingProvider:
    """Gemini text embeddings with separate retrieval task encodings."""

    provider_id = "gemini"
    document_task_type = "RETRIEVAL_DOCUMENT"
    query_task_type = "RETRIEVAL_QUERY"
    batch_size = 32
    supported_dimensions = frozenset({128, 256, 512, 768, 1024, 1536, 2048, 3072})

    def __init__(self, api_key: str, model: str, dimension: int, *, client=None) -> None:
        if model != "gemini-embedding-001":
            raise EmbeddingError("The configured Gemini embedding model is not supported by this adapter.")
        if dimension not in self.supported_dimensions:
            raise EmbeddingError("Gemini embedding dimension must be one of the supported output sizes.")
        self.model = model
        self.dimension = dimension
        self._client = client or genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(
                timeout=30000,
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )
        self._owns_client = client is None

    def close(self) -> None:
        if self._owns_client and self._client is not None:
            self._client.close()
            self._client = None

    def embed(self, texts: list[str]) -> list[list[float]]:
        return self.embed_documents(texts)

    @property
    def identity(self) -> str:
        return f"gemini:{self.model}:{self.dimension}:retrieval-document-query-v1"

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return self._embed(texts, task_type="RETRIEVAL_DOCUMENT")

    def embed_queries(self, texts: list[str]) -> list[list[float]]:
        return self._embed(texts, task_type="RETRIEVAL_QUERY")

    def _embed(self, texts: list[str], *, task_type: str) -> list[list[float]]:
        if not texts:
            return []
        if any(not isinstance(text, str) or not text.strip() for text in texts):
            raise EmbeddingError("Embedding input must contain non-empty text values.")
        vectors = []
        try:
            for offset in range(0, len(texts), self.batch_size):
                batch = texts[offset:offset + self.batch_size]
                response = self._client.models.embed_content(
                    model=self.model,
                    contents=batch,
                    config=types.EmbedContentConfig(
                        task_type=task_type,
                        output_dimensionality=self.dimension,
                        http_options=types.HttpOptions(
                            timeout=30000,
                            retry_options=types.HttpRetryOptions(attempts=1),
                        ),
                    ),
                )
                embeddings = getattr(response, "embeddings", None) or []
                vectors.extend([list(item.values or []) for item in embeddings])
        except genai_errors.APIError as exc:
            status = getattr(exc, "code", None)
            text = str(getattr(exc, "message", "") or "").lower()
            if status == 429 and any(word in text for word in ("daily", "quota", "billing", "exhausted")):
                raise EmbeddingError("Gemini embedding quota is exhausted.") from None
            raise EmbeddingError("Gemini embedding request failed.") from None
        except (httpx.TimeoutException, TimeoutError):
            raise EmbeddingError("Gemini embedding request timed out.") from None
        except (httpx.HTTPError, OSError):
            raise EmbeddingError("Gemini embedding provider is unavailable.") from None
        except EmbeddingError:
            raise
        except Exception:
            raise EmbeddingError("Gemini embedding provider returned an invalid response.") from None
        return validate_vectors(vectors, self.dimension, len(texts))
