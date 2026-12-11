"""Mocked Gemini adapter and configuration coverage; no Google API requests."""

import json
import asyncio
import base64
from types import SimpleNamespace

import pytest
from google.genai import types
from pydantic import SecretStr, ValidationError

from backend.app.agent.gemini_provider import GeminiProvider
from backend.app.agent.provider import FunctionSpec, ProviderError
from backend.app.agent.recovery import classify_failure
from backend.app.core.config import Settings
from backend.app.policy.embeddings import EmbeddingError, FakeEmbeddingProvider, GeminiEmbeddingProvider
from backend.app.providers import build_agent_provider, build_embedding_provider


def _settings(**kwargs):
    defaults = {"_env_file": None, "EXECUTION_MODE": "LIVE", "AI_PROVIDER": "gemini",
                "EMBEDDING_PROVIDER": "gemini", "OPENAI_API_KEY": None,
                "GEMINI_API_KEY": SecretStr("mock-gemini-key")}
    defaults.update(kwargs)
    return Settings(**defaults)


def _function_response(*calls, reason="STOP"):
    parts = [types.Part(function_call=types.FunctionCall(name=name, args=args, id=call_id),
                        thought_signature=b"opaque-signature" if index == 0 else None)
             for index, (call_id, name, args) in enumerate(calls)]
    candidate = types.Candidate(content=types.Content(role="model", parts=parts), finish_reason=reason)
    return types.GenerateContentResponse(candidates=[candidate])


class FakeAsyncModels:
    def __init__(self, response):
        self.response = response
        self.kwargs = None

    async def generate_content(self, **kwargs):
        self.kwargs = kwargs
        return self.response


class FakeGeminiClient:
    def __init__(self, response):
        self.models = SimpleNamespace(embed_content=None)
        self.aio = SimpleNamespace(models=FakeAsyncModels(response))


def test_gemini_tool_call_is_manual_and_keeps_only_opaque_protocol_data():
    async def run():
        client = FakeGeminiClient(_function_response(("call-1", "lookup", {"order_number": "DEMO-1"})))
        provider = GeminiProvider(_settings(), client=client)
        turn = await provider.decide(
            messages=[{"role": "system", "content": "trusted instructions"}, {"role": "user", "content": "look up"}],
            tools=(FunctionSpec("lookup", "Lookup one fictional order", {"type": "object"}),), timeout=3,
        )
        assert turn.calls[0].name == "lookup"
        assert json.loads(turn.calls[0].arguments) == {"order_number": "DEMO-1"}
        assert turn.calls[0].provider_metadata[0]["thought_signature"] == base64.b64encode(b"opaque-signature").decode()
        config = client.aio.models.kwargs["config"]
        assert config.automatic_function_calling.disable is True
        assert config.tool_config.function_calling_config.mode == "ANY"
        assert client.aio.models.kwargs["model"] == "gemini-4-hydrogen"
    asyncio.run(run())


def test_gemini_multiple_calls_and_function_response_round_trip():
    async def run():
        response = _function_response(
            ("call-1", "first", {"x": 1}), ("call-2", "second", {"y": 2}),
        )
        expected_signature = response.candidates[0].content.parts[0].thought_signature
        client = FakeGeminiClient(response)
        provider = GeminiProvider(_settings(), client=client)
        turn = await provider.decide(messages=[{"role": "user", "content": "run both"}], tools=(
            FunctionSpec("first", "first", {"type": "object"}),
            FunctionSpec("second", "second", {"type": "object"}),
        ), timeout=3)
        assert [call.call_id for call in turn.calls] == ["call-1", "call-2"]
        assert turn.calls[0].provider_metadata and turn.calls[1].provider_metadata is None
        history = [
            {"role": "user", "content": "run both"},
            {"role": "assistant", "tool_calls": [{"id": "call-1", "function": {"name": "first"}}],
             "gemini_parts": turn.calls[0].provider_metadata},
            {"role": "tool", "tool_call_id": "call-1", "content": '{"ok":true}'},
            {"role": "assistant", "tool_calls": [{"id": "call-2", "function": {"name": "second"}}]},
            {"role": "tool", "tool_call_id": "call-2", "content": '{"ok":true}'},
        ]
        contents, system = provider._translate_messages(history, {"first", "second"})
        assert system == ""
        assert contents[1].role == "model"
        assert contents[1].parts[0].thought_signature == expected_signature
        assert contents[2].parts[0].function_response.name == "first"
        assert contents[3].parts[0].function_response.name == "second"
    asyncio.run(run())


def test_gemini_rejects_unknown_malformed_and_safety_blocked_responses():
    async def run():
        for response in (_function_response(("id", "outside_allowlist", {})),
                         _function_response(("id", "tool", {}), reason="SAFETY")):
            provider = GeminiProvider(_settings(), client=FakeGeminiClient(response))
            with pytest.raises(ProviderError):
                await provider.decide(messages=[{"role": "user", "content": "x"}],
                                      tools=(FunctionSpec("tool", "tool", {"type": "object"}),), timeout=3)
    asyncio.run(run())


def test_provider_selection_does_not_require_openai_key_and_demo_stays_fake():
    settings = _settings(OPENAI_API_KEY=None)
    reasoning = build_agent_provider(settings)
    embeddings = build_embedding_provider(settings)
    assert reasoning.provider_id == "gemini"
    assert reasoning.model == settings.GEMINI_MODEL
    assert embeddings.provider_id == "gemini"
    assert embeddings.identity.startswith("gemini:gemini-embedding-001:768:")
    demo = Settings(_env_file=None, EXECUTION_MODE="DEMO", AI_PROVIDER="gemini", EMBEDDING_PROVIDER="gemini")
    assert build_agent_provider(demo).provider_id == "demo"
    assert isinstance(build_embedding_provider(demo), FakeEmbeddingProvider)


def test_unknown_providers_and_missing_selected_gemini_key_fail_cleanly():
    with pytest.raises(ValidationError):
        Settings(_env_file=None, AI_PROVIDER="other")
    with pytest.raises(ValidationError):
        Settings(_env_file=None, EMBEDDING_PROVIDER="other")
    with pytest.raises(ValueError, match="GEMINI_API_KEY"):
        build_agent_provider(_settings(GEMINI_API_KEY=None))


def test_gemini_error_taxonomy_separates_retryable_limits_from_quota():
    assert classify_failure("GEMINI_RATE_LIMITED").retryable
    assert classify_failure("GEMINI_UNAVAILABLE").retryable
    assert not classify_failure("GEMINI_QUOTA_EXHAUSTED").retryable
    assert not classify_failure("GEMINI_AUTH_ERROR").retryable


def test_gemini_embeddings_use_distinct_retrieval_tasks_and_validate_vectors():
    calls = []

    class Models:
        @staticmethod
        def embed_content(**kwargs):
            calls.append(kwargs)
            return SimpleNamespace(embeddings=[SimpleNamespace(values=[1.0] + [0.0] * 767)
                                               for _ in kwargs["contents"]])

    client = SimpleNamespace(models=Models())
    provider = GeminiEmbeddingProvider("mock-key", "gemini-embedding-001", 768, client=client)
    assert len(provider.embed_documents(["policy text"])[0]) == 768
    assert len(provider.embed_queries(["search query"])[0]) == 768
    assert [item["config"].task_type for item in calls] == ["RETRIEVAL_DOCUMENT", "RETRIEVAL_QUERY"]
    assert calls[0]["config"].output_dimensionality == 768
    assert provider.identity != "fake:fake-hash-v1:384:token-hash-v1"
    assert provider.document_task_type == "RETRIEVAL_DOCUMENT"
    assert provider.query_task_type == "RETRIEVAL_QUERY"
    with pytest.raises(EmbeddingError):
        GeminiEmbeddingProvider("key", "gemini-embedding-001", 100)


def test_gemini_embedding_batch_order_count_and_dimension_are_preserved():
    calls = []

    class Models:
        @staticmethod
        def embed_content(**kwargs):
            calls.append(kwargs)
            # Response ordering follows the provider's input ordering.
            return SimpleNamespace(embeddings=[
                SimpleNamespace(values=[1.0, 0.0] + [0.0] * 766),
                SimpleNamespace(values=[0.0, 1.0] + [0.0] * 766),
            ])

    provider = GeminiEmbeddingProvider(
        "mock-key", "gemini-embedding-001", 768,
        client=SimpleNamespace(models=Models()),
    )
    vectors = provider.embed_documents(["first", "second"])

    assert len(vectors) == 2 and all(len(vector) == 768 for vector in vectors)
    assert vectors[0][:2] == [1.0, 0.0]
    assert vectors[1][:2] == [0.0, 1.0]
    assert calls[0]["contents"] == ["first", "second"]
    assert calls[0]["config"].task_type == "RETRIEVAL_DOCUMENT"
    assert calls[0]["config"].output_dimensionality == 768


def test_gemini_embedding_response_rejects_nonfinite_values():
    class Models:
        @staticmethod
        def embed_content(**kwargs):
            return SimpleNamespace(embeddings=[SimpleNamespace(values=[float("nan")] + [0.0] * 767)])

    provider = GeminiEmbeddingProvider("mock-key", "gemini-embedding-001", 768,
                                       client=SimpleNamespace(models=Models()))
    with pytest.raises(EmbeddingError):
        provider.embed_queries(["fictional query"])
