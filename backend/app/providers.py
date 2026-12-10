"""Central provider construction for application and policy workflows."""

from backend.app.agent.demo_provider import DemoProvider
from backend.app.agent.gemini_provider import GeminiProvider
from backend.app.agent.openai_provider import OpenAIProvider
from backend.app.core.config import Settings
from backend.app.policy.embeddings import FakeEmbeddingProvider, GeminiEmbeddingProvider, OpenAIEmbeddingProvider


class ProviderConfigurationError(ValueError):
    pass


def build_agent_provider(settings: Settings):
    if settings.EXECUTION_MODE == "DEMO":
        return DemoProvider()
    if settings.AI_PROVIDER == "openai":
        return OpenAIProvider(settings)
    if settings.AI_PROVIDER == "gemini":
        if not settings.GEMINI_API_KEY or not settings.GEMINI_API_KEY.get_secret_value().strip():
            raise ProviderConfigurationError("GEMINI_API_KEY is required for the selected Gemini reasoning provider.")
        return GeminiProvider(settings)
    raise ProviderConfigurationError("Unsupported reasoning provider.")


def build_embedding_provider(settings: Settings):
    if settings.EXECUTION_MODE == "DEMO":
        return FakeEmbeddingProvider()
    if settings.EMBEDDING_PROVIDER == "openai":
        secret = settings.OPENAI_API_KEY
        if not secret or not secret.get_secret_value().strip():
            return None
        return OpenAIEmbeddingProvider(secret.get_secret_value().strip(), settings.OPENAI_EMBEDDING_MODEL)
    if settings.EMBEDDING_PROVIDER == "gemini":
        secret = settings.GEMINI_API_KEY
        if not secret or not secret.get_secret_value().strip():
            return None
        return GeminiEmbeddingProvider(secret.get_secret_value().strip(), settings.GEMINI_EMBEDDING_MODEL,
                                       settings.GEMINI_EMBEDDING_DIMENSION)
    raise ProviderConfigurationError("Unsupported embedding provider.")
