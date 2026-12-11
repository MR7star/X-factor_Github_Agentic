"""Opt-in, bounded live Gemini smoke test isolated from development data."""

import argparse
from datetime import UTC, datetime
from hashlib import sha256
import json
from pathlib import Path
import re
import tempfile

from alembic import command
from alembic.config import Config

from backend.app.agent.gemini_provider import GeminiProvider
from backend.app.agent.contracts import ExecutionStatus, TrustedCustomerContext
from backend.app.agent.service import AgentService
from backend.app.agent.tool_catalog import TOOL_SPECS
from backend.app.core.config import get_settings
from backend.app.db.session import Database
from backend.app.models import PolicyChunk, PolicyDocument
from backend.app.policy.embeddings import GeminiEmbeddingProvider
from backend.app.policy.index import PolicyVectorIndex
from backend.seed_demo import DEMO_CUSTOMER_IDS, seed_demo
from backend.app.verification.contracts import VerificationStatus


_EXPECTED_READ_TOOLS = frozenset({"get_order_status", "get_order_details"})
_KNOWN_TOOL_NAMES = frozenset(item.name for item in TOOL_SPECS)
_EXPECTED_ORDER_NUMBER = "DEMO-ORDER-REPLACE"
_VERIFICATION_STATUSES = frozenset(item.value for item in VerificationStatus)


def _safe_status(value, choices: set[str] | frozenset[str]) -> str:
    candidate = getattr(value, "value", value)
    return candidate if isinstance(candidate, str) and candidate in choices else "UNKNOWN"


def _safe_reason_code(value) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"[A-Z0-9_]{1,64}", value):
        return "OTHER"
    return value


def _utc_effective_date():
    """Use the same UTC calendar date as policy eligibility filtering."""
    return datetime.now(UTC).date()


def read_only_result_diagnostics(result) -> dict[str, object]:
    """Validate the live smoke result against authoritative read-only evidence."""
    status_values = frozenset(item.value for item in ExecutionStatus)
    actual_status = _safe_status(getattr(result, "status", None), status_values)
    raw_tool_calls = getattr(result, "tool_calls", None)
    tool_calls = raw_tool_calls if type(raw_tool_calls) is int and raw_tool_calls >= 0 else None
    observations = getattr(result, "observations", None)
    observations = observations if isinstance(observations, (list, tuple)) else []
    tools = []
    successful_evidence = set()
    requested_order_observed = False
    unexpected_tool = False
    for observation in observations:
        name = getattr(observation, "tool", None)
        if isinstance(name, str) and name in _KNOWN_TOOL_NAMES:
            tools.append(name)
        else:
            tools.append("unrecognized_tool")
        if name not in _EXPECTED_READ_TOOLS:
            unexpected_tool = True
        if name in _EXPECTED_READ_TOOLS:
            evidence_id = getattr(observation, "evidence_id", None)
            data = getattr(observation, "data", None)
            order_matches = isinstance(data, dict) and data.get("order_number") == _EXPECTED_ORDER_NUMBER
            if getattr(observation, "success", False) and isinstance(evidence_id, str) and evidence_id:
                requested_order_observed = requested_order_observed or order_matches
            if (getattr(observation, "success", False) and order_matches
                    and isinstance(evidence_id, str) and evidence_id):
                successful_evidence.add(evidence_id)
        else:
            continue

    verification_results = getattr(result, "verification_results", None)
    verification_results = verification_results if isinstance(verification_results, (list, tuple)) else []
    verification_statuses = []
    reason_codes = []
    verified_evidence = set()
    all_verified = bool(verification_results)
    for verification in verification_results:
        get_value = verification.get if isinstance(verification, dict) else lambda key, default=None: getattr(
            verification, key, default
        )
        verification_status = _safe_status(get_value("status"), _VERIFICATION_STATUSES)
        verification_statuses.append(verification_status)
        verification_type = _safe_status(get_value("verification_type"), {"READ_ONLY", "REFUND", "REPLACEMENT"})
        if verification_status != VerificationStatus.VERIFIED.value or verification_type != "READ_ONLY":
            all_verified = False
        reason = get_value("reason_code")
        if reason:
            reason_codes.append(_safe_reason_code(reason))
        evidence = get_value("evidence", [])
        for item in evidence if isinstance(evidence, (list, tuple)) else []:
            if isinstance(item, dict):
                historical_id = item.get("historical_evidence_id")
            else:
                historical_id = getattr(item, "historical_evidence_id", None)
            if (verification_status == VerificationStatus.VERIFIED.value and verification_type == "READ_ONLY"
                    and isinstance(historical_id, str) and historical_id):
                verified_evidence.add(historical_id)

    required_evidence_exists = bool(successful_evidence & verified_evidence)
    failed_conditions = []
    if actual_status != ExecutionStatus.COMPLETED.value:
        failed_conditions.append("terminal_status_not_completed")
    if tool_calls is None or tool_calls < 1:
        failed_conditions.append("no_tool_calls_recorded")
    if tool_calls is not None and tool_calls < len(observations):
        failed_conditions.append("tool_call_count_below_observation_count")
    if unexpected_tool:
        failed_conditions.append("unexpected_or_mutating_tool_observed")
    if not tools or not any(tool in _EXPECTED_READ_TOOLS for tool in tools):
        failed_conditions.append("no_supported_order_status_tool_observed")
    if not requested_order_observed:
        failed_conditions.append("requested_order_not_observed")
    if not successful_evidence:
        failed_conditions.append("no_successful_order_status_evidence")
    if not verification_results:
        failed_conditions.append("independent_verification_missing")
    elif not all_verified:
        failed_conditions.append("independent_verification_not_verified")
    if not required_evidence_exists:
        failed_conditions.append("successful_evidence_not_independently_verified")

    return {
        "actual_status": actual_status,
        "expected_status": ExecutionStatus.COMPLETED.value,
        "actual_tool_call_count": tool_calls,
        "expected_tool_call_requirement": (
            f"at least one successful get_order_status or get_order_details call for {_EXPECTED_ORDER_NUMBER}; "
            "read-only verification must be VERIFIED and linked to its evidence"
        ),
        "tool_names_invoked": sorted(set(tools)),
        "verification_statuses": sorted(set(verification_statuses)),
        "verification_reason_codes": sorted(set(reason_codes)),
        "required_evidence_exists": required_evidence_exists,
        "failed_conditions": failed_conditions,
    }


def validate_read_only_smoke_result(result) -> dict[str, object]:
    diagnostics = read_only_result_diagnostics(result)
    if diagnostics["failed_conditions"]:
        print("Read-only agent validation: " + json.dumps(diagnostics, sort_keys=True))
        raise RuntimeError("The bounded read-only agent request failed smoke validation.")
    return diagnostics


def require_synthetic_retrieval(matches, diagnostics: dict, *, reasoning_calls: int,
                                embedding_inputs: int) -> None:
    if matches:
        return
    report = {
        **diagnostics,
        "reasoning_calls_used": reasoning_calls,
        "embedding_inputs_used": embedding_inputs,
        "failure_reason": "no_policy_chunks_survived_index_and_search_filters",
    }
    print("Synthetic Gemini retrieval diagnostics: " + json.dumps(report, sort_keys=True))
    raise RuntimeError("Synthetic Gemini policy retrieval produced no matches; diagnostics were printed above.")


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
        self.document_task_type = inner.document_task_type
        self.query_task_type = inner.query_task_type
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

            document_text = (
                "For a delivered order, the current delivery status can be checked by its order number. "
                "This fictional policy does not approve refunds or replacements."
            )
            query_text = "What is the current delivery status for order DEMO-ORDER-REPLACE?"
            vector = embedding.embed_documents([document_text])[0]
            with database.session() as session, session.begin():
                with session.no_autoflush:
                    document = PolicyDocument(
                        policy_identifier="GEMINI-SMOKE", title="Delivered order status lookup", version="1",
                        source="synthetic-smoke.txt", effective_date=_utc_effective_date(), active=True,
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
                index = PolicyVectorIndex(index_root, embedding)
                index.rebuild(session)
                matches, retrieval_diagnostics = index.search_with_diagnostics(
                    session, query_text, top_k=settings.POLICY_RETRIEVAL_TOP_K,
                    min_score=settings.POLICY_RETRIEVAL_MIN_SCORE,
                )
            require_synthetic_retrieval(
                matches, retrieval_diagnostics,
                reasoning_calls=reasoning.calls, embedding_inputs=embedding.inputs,
            )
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
            diagnostics = validate_read_only_smoke_result(result)
            print("Read-only agent validation: passed " + json.dumps(diagnostics, sort_keys=True))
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
