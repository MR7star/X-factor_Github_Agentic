"""Opt-in, bounded live Gemini smoke test isolated from development data."""

import argparse
from datetime import UTC, date
from hashlib import sha256
import json
from pathlib import Path
import tempfile
from uuid import uuid4

from alembic import command
from alembic.config import Config

from backend.app.agent.gemini_provider import GeminiProvider
from backend.app.agent.service import AgentService
from backend.app.agent.tool_catalog import TOOL_SPECS
from backend.app.agent.contracts import TrustedCustomerContext
from backend.app.core.config import get_settings
from backend.app.db.session import Database
from backend.app.models import PolicyChunk, PolicyDocument
from backend.app.policy.embeddings import GeminiEmbeddingProvider
from backend.app.policy.index import PolicyVectorIndex
from backend.seed_demo import DEMO_CUSTOMER_IDS, seed_demo


class _BoundedProvider:
    provider_id = "gemini"

    def __init__(self, inner, maximum: int) -> None:
        self.inner = inner
        self.model = inner.model
        self.calls = 0
        self.maximum = maximum

    async def decide(self, **kwargs):
        self.calls += 1
        if self.calls > self.maximum:
            raise RuntimeError("The configured live reasoning-call budget was exceeded.")
        return await self.inner.decide(**kwargs)

    async def aclose(self):
        await self.inner.aclose()


class _BoundedEmbedding:
    provider_id = "gemini"

    def __init__(self, inner, maximum: int) -> None:
        self.inner = inner
        self.model = inner.model
        self.dimension = inner.dimension
        self.identity = inner.identity
        self.maximum = maximum
        self.inputs = 0

    def _use(self, method, texts):
        if self.inputs + len(texts) > self.maximum:
            raise RuntimeError("The configured live embedding-input budget was exceeded.")
        self.inputs += len(texts)
        return method(texts)

    def embed(self, texts):
        return self.embed_documents(texts)

    def embed_documents(self, texts):
        return self._use(self.inner.embed_documents, texts)

    def embed_queries(self, texts):
        return self._use(self.inner.embed_queries, texts)

    def close(self):
        self.inner.close()


def _migrate(database_url: str) -> None:
    root = Path(__file__).resolve().parents[1]
    config = Config(str(root / "alembic.ini"))
    config.set_main_option("sqlalchemy.url", database_url.replace("%", "%%"))
    command.upgrade(config, "head")


async def _run_live(args) -> int:
    settings = get_settings()
    if settings.AI_PROVIDER != "gemini" or settings.EMBEDDING_PROVIDER != "gemini":
        print("Set AI_PROVIDER=gemini and EMBEDDING_PROVIDER=gemini before the opt-in smoke test.")
        return 2
    secret = settings.GEMINI_API_KEY
    key = secret.get_secret_value().strip() if secret else ""
    if not key:
        print("GEMINI_API_KEY is not configured; no live verification performed.")
        return 2

    with tempfile.TemporaryDirectory(prefix="xfactor-gemini-smoke-") as temp:
        root = Path(temp)
        url = f"sqlite:///{(root / 'smoke.db').as_posix()}"
        _migrate(url)
        database = Database(url)
        raw_embedding = GeminiEmbeddingProvider(key, settings.GEMINI_EMBEDDING_MODEL,
                                                 settings.GEMINI_EMBEDDING_DIMENSION)
        embedding = _BoundedEmbedding(raw_embedding, args.max_embedding_inputs)
        reasoning = _BoundedProvider(GeminiProvider(settings), args.max_reasoning_calls)
        try:
            # The direct two-call probe verifies manual proposal/response round-tripping only.
            read_only_tools = tuple(tool for tool in TOOL_SPECS if tool.name == "get_order_status")
            proposal = await reasoning.decide(messages=[
                {"role": "system", "content": "Smoke-test only. Never claim to execute an operation."},
                {"role": "user", "content": "Propose the get_order_status function for DEMO-ORDER-REPLACE."},
            ], tools=read_only_tools, timeout=min(30, settings.AGENT_TIMEOUT_SECONDS))
            if not proposal.calls or proposal.calls[0].name != "get_order_status":
                raise RuntimeError("Gemini did not propose the allowed read-only smoke function.")
            first = proposal.calls[0]
            history = [
                {"role": "system", "content": "Smoke-test only. Never claim to execute an operation."},
                {"role": "user", "content": "Propose the get_order_status function for DEMO-ORDER-REPLACE."},
                {"role": "assistant", "tool_calls": [{"id": first.call_id,
                    "function": {"name": first.name, "arguments": first.arguments}}],
                    **({"gemini_parts": first.provider_metadata} if first.provider_metadata else {})},
                {"role": "tool", "tool_call_id": first.call_id,
                 "content": json.dumps({"smoke_test_only": True, "status": "DEMO_RESPONSE"})},
            ]
            await reasoning.decide(messages=history, tools=read_only_tools,
                                   timeout=min(30, settings.AGENT_TIMEOUT_SECONDS))
            print("Gemini reasoning and manual function-response round trip: passed")

            document_text = "Fictional policy: delivered demo orders may be checked for current status."
            query_text = "Check the status of a delivered demo order."
            vector = embedding.embed_documents([document_text])[0]
            with database.session() as session, session.begin():
                with session.no_autoflush:
                    document = PolicyDocument(
                        policy_identifier="GEMINI-SMOKE", title="Fictional smoke policy", version="1",
                        source="synthetic-smoke.txt", effective_date=date.today(), active=True,
                        category="returns", content_hash=sha256(document_text.encode()).hexdigest(),
                        embedding_model=embedding.identity,
                    )
                    session.add(document)
                    session.flush()
                    session.add(PolicyChunk(
                        document_id=document.id, chunk_identifier=sha256(b"gemini-smoke-chunk").hexdigest(),
                        ordinal=0, section_identifier="1", section_title="Fictional policy",
                        text=document_text, embedding_json=json.dumps(vector), embedding_model=embedding.identity,
                    ))
            index_root = root / "policy-index"
            with database.session() as session:
                PolicyVectorIndex(index_root, embedding).rebuild(session)
                matches = PolicyVectorIndex(index_root, embedding).search(
                    session, query_text, top_k=1, min_score=-1,
                )
            if not matches:
                raise RuntimeError("Synthetic Gemini policy retrieval produced no matches.")
            print("Gemini embeddings and isolated synthetic policy retrieval: passed")

            with database.session() as session:
                seed_demo(session)
            service = AgentService(settings, database, provider=reasoning, policy_provider=embedding)
            result = await service.run(
                "Show the status of DEMO-ORDER-REPLACE.",
                trusted_context=TrustedCustomerContext(customer_id=DEMO_CUSTOMER_IDS[0]),
            )
            print(f"Full agent graph: {result.status.value} ({result.tool_calls} X-Factor tool calls)")
            print(f"Budgets used: reasoning={reasoning.calls}/{args.max_reasoning_calls}, "
                  f"embedding_inputs={embedding.inputs}/{args.max_embedding_inputs}")
            if result.status.value != "completed":
                raise RuntimeError("The bounded read-only agent request did not complete successfully.")
            return 0
        finally:
            await reasoning.aclose()
            embedding.close()
            database.dispose()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--confirm-live", action="store_true",
                        help="Explicitly allow bounded external Gemini API requests.")
    parser.add_argument("--max-reasoning-calls", type=int, default=6, choices=range(2, 9))
    parser.add_argument("--max-embedding-inputs", type=int, default=64, choices=range(1, 129))
    args = parser.parse_args()
    settings = get_settings()
    secret = settings.GEMINI_API_KEY
    configured = bool(secret and secret.get_secret_value().strip())
    print(f"Gemini model: {settings.GEMINI_MODEL}; embeddings: {settings.GEMINI_EMBEDDING_MODEL}/"
          f"{settings.GEMINI_EMBEDDING_DIMENSION}; key configured: {configured}")
    if not args.confirm_live:
        print("Configuration checked. No external API requests were made; pass --confirm-live to opt in.")
        return 0
    import asyncio
    return asyncio.run(_run_live(args))


if __name__ == "__main__":
    raise SystemExit(main())
