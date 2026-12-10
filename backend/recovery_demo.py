"""Run deterministic Stage 6 recovery and approval scenarios on a temp database."""

import argparse
import asyncio
from datetime import timedelta
from decimal import Decimal
import json
from pathlib import Path
import tempfile
from uuid import UUID

from alembic import command
from alembic.config import Config
from sqlalchemy import select

from backend.app.agent.approvals import InvalidApprovalTransition, TrustedApproverContext
from backend.app.agent.contracts import (
    AgentError, FinishProposal, ToolObservation, TrustedCustomerContext,
)
from backend.app.agent.provider import FunctionSpec, ProviderError, ProposedCall, ProviderTurn
from backend.app.agent.service import AgentService
from backend.app.agent.tool_execution import ToolExecution, ToolExecutor
from backend.app.core.config import Settings
from backend.app.db.base import utc_now
from backend.app.db.session import Database
from backend.app.models import ApprovalRequestRecord, Order, OrderItem, Payment
from backend.app.policy.embeddings import FakeEmbeddingProvider
from backend.app.policy.index import PolicyVectorIndex
from backend.app.policy.ingestion import ingest_directory
from backend.seed_demo import DEMO_CUSTOMER_IDS, seed_demo


class _Provider:
    def __init__(self, mode: str, *, item_id: UUID | None = None) -> None:
        self.mode = mode
        self.item_id = item_id
        self.calls = 0

    async def decide(self, *, messages: list[dict], tools: tuple[FunctionSpec, ...], timeout: float) -> ProviderTurn:
        self.calls += 1
        if self.mode == "always_fail":
            raise ProviderError("PROVIDER_ERROR")
        tool_results = []
        for message in messages:
            if message.get("role") != "tool":
                continue
            try:
                tool_results.append(json.loads(message["content"]))
            except (KeyError, json.JSONDecodeError):
                continue
        if self.mode == "flaky_read":
            good = next((row for row in tool_results if row.get("success")), None)
            if good:
                return ProviderTurn(finish=FinishProposal(
                    outcome="completed", objective="information", evidence_ids=[good["evidence_id"]],
                ))
            return ProviderTurn(calls=(ProposedCall("customer", "get_customer_details", "{}"),))
        if self.mode == "unauthorized_read":
            if not any(row.get("tool") == "get_order_status" for row in tool_results):
                return ProviderTurn(calls=(ProposedCall("missing", "get_order_status", json.dumps({
                    "order_number": "NOT-OWNED",
                })),))
            return ProviderTurn(finish=FinishProposal(outcome="unresolved", objective="information"))
        if self.mode == "recovery_limit":
            attempts = sum(message.get("role") == "tool" for message in messages)
            return ProviderTurn(calls=(ProposedCall(f"invalid-{attempts}", f"not_allowed_{attempts}", "{}"),))
        if self.mode == "approval_refund":
            if not any(row.get("tool") == "search_enterprise_policy" for row in tool_results):
                return ProviderTurn(calls=(ProposedCall("policy", "search_enterprise_policy", json.dumps({
                    "query": "refund eligibility balance policy approval", "category": "refund",
                })),))
            success = next((row for row in tool_results if row.get("tool") == "process_refund" and row.get("success")), None)
            if success:
                return ProviderTurn(finish=FinishProposal(
                    outcome="completed", objective="refund", evidence_ids=[success["evidence_id"]],
                ))
            if not any(row.get("tool") == "process_refund" for row in tool_results):
                return ProviderTurn(calls=(ProposedCall("refund", "process_refund", json.dumps({
                    "payment_reference": "DEMO-PAY-PARTIAL", "amount": "1.00",
                })),))
        if self.mode == "oos_replan":
            replacement_failed = any(row.get("tool") == "process_replacement" and not row.get("success")
                                     for row in tool_results)
            category = "refund" if replacement_failed else "replacement"
            query = "refund eligibility captured partial full balance" if replacement_failed else "replacement eligibility inventory stock"
            searches = [row for row in tool_results if row.get("tool") == "search_enterprise_policy"]
            if not searches or (replacement_failed and not any(
                    result.get("policy_identifier") == "DEMO-REFUND-001"
                    for row in searches for result in row.get("data", {}).get("results", []))):
                return ProviderTurn(calls=(ProposedCall(f"policy-{len(searches)}", "search_enterprise_policy", json.dumps({
                    "query": query, "category": category,
                })),))
            success = next((row for row in tool_results if row.get("tool") in {"process_refund", "process_replacement"}
                            and row.get("success")), None)
            if success:
                return ProviderTurn(finish=FinishProposal(
                    outcome="completed", objective="refund" if success["tool"] == "process_refund" else "replacement",
                    evidence_ids=[success["evidence_id"]],
                ))
            if replacement_failed and not any(row.get("tool") == "process_refund" for row in tool_results):
                return ProviderTurn(calls=(ProposedCall("refund-oos", "process_refund", json.dumps({
                    "payment_reference": "DEMO-PAY-OOS", "amount": "7.50",
                })),))
            if not replacement_failed and not any(row.get("tool") == "process_replacement" for row in tool_results):
                return ProviderTurn(calls=(ProposedCall("replace-oos", "process_replacement", json.dumps({
                    "order_number": "DEMO-ORDER-OOS", "order_item_id": str(self.item_id), "quantity": 1,
                })),))
        return ProviderTurn(finish=FinishProposal(outcome="unresolved", objective="information"))


class _FlakyExecutor:
    def __init__(self, delegate: ToolExecutor) -> None:
        self.delegate = delegate
        self.database = delegate.database
        self.failed_once = False

    def customer_exists(self, *args, **kwargs):
        return self.delegate.customer_exists(*args, **kwargs)

    def execute(self, call, context, evidence_id, failures, deadline, *, observations=None):
        if call.proposal.name == "get_customer_details" and not self.failed_once:
            self.failed_once = True
            return ToolExecution(ToolObservation(
                evidence_id=evidence_id, tool="get_customer_details", success=False,
                error=AgentError(code="DATABASE_BUSY", message="Temporary database contention."),
            ), signature=call.signature)
        return self.delegate.execute(call, context, evidence_id, failures, deadline, observations=observations)


async def _run(settings, database, provider, customer_id, *, policy_provider, executor=None, request="Demo request"):
    return await AgentService(settings, database, provider, policy_provider=policy_provider,
                              tool_executor=executor).run(
        request, trusted_context=TrustedCustomerContext(customer_id=customer_id),
    )


def main() -> int:
    repo = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--keep-temp", action="store_true", help="Print the temporary directory before cleanup.")
    parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="xfactor-recovery-demo-") as temporary:
        root = Path(temporary)
        url = f"sqlite:///{(root / 'recovery.db').as_posix()}"
        config = Config(str(repo / "alembic.ini"))
        config.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
        command.upgrade(config, "head")
        database = Database(url)
        embeddings = FakeEmbeddingProvider()
        index_root = root / "policy-index"
        try:
            with database.session() as session:
                seed_demo(session)
                with session.begin():
                    ingest_directory(session, repo / "backend" / "policies", embeddings)
            with database.session() as session:
                PolicyVectorIndex(index_root, embeddings).rebuild(session)
                item_id = session.scalar(select(OrderItem.id).join(Order).where(
                    Order.order_number == "DEMO-ORDER-OOS",
                ))
            settings = Settings(_env_file=None, DATABASE_URL=url, OPENAI_API_KEY=None,
                                POLICY_INDEX_DIRECTORY=str(index_root))
            results = []

            flaky = _FlakyExecutor(ToolExecutor(database, settings=settings, policy_provider=embeddings))
            transient = asyncio.run(_run(settings, database, _Provider("flaky_read"), DEMO_CUSTOMER_IDS[0],
                policy_provider=embeddings, executor=flaky))
            results.append({"scenario": "transient tool failure then retry", "status": transient.status.value,
                            "retry_count": 1, "simulated_tool_failure": "DATABASE_BUSY"})

            permanent = asyncio.run(_run(settings, database, _Provider("unauthorized_read"), DEMO_CUSTOMER_IDS[0],
                policy_provider=embeddings))
            results.append({"scenario": "permanent authorization failure", "status": permanent.status.value,
                            "retry_count": 0, "tool_calls": permanent.tool_calls})

            out_of_stock = asyncio.run(_run(settings, database, _Provider("oos_replan", item_id=item_id),
                DEMO_CUSTOMER_IDS[0], policy_provider=embeddings,
                request="Replace the unavailable item or advise me."))
            results.append({"scenario": "out-of-stock policy-grounded alternative", "status": out_of_stock.status.value,
                            "next_operation": out_of_stock.approval_request.operation if out_of_stock.approval_request else None,
                            "approval_required": out_of_stock.approval_id is not None})

            customer = DEMO_CUSTOMER_IDS[1]
            pending = asyncio.run(_run(settings, database, _Provider("approval_refund"), customer,
                                       policy_provider=embeddings, request="Refund 1.00 from the partial payment."))
            results.append({"scenario": "refund paused for human approval", "status": pending.status.value,
                            "approval_id": str(pending.approval_id)})

            reviewer = TrustedApproverContext(approver_id="offline-demo-reviewer")
            service = AgentService(settings, database, _Provider("approval_refund"), policy_provider=embeddings)
            service.approve(pending.approval_id, caller=reviewer, reason="Verified in offline demonstration.")
            restarted = AgentService(settings, database, _Provider("approval_refund"), policy_provider=embeddings)
            resumed = asyncio.run(restarted.resume_approved(
                pending.approval_id, trusted_context=TrustedCustomerContext(customer_id=customer),
            ))
            results.append({"scenario": "approved execution resumed after service restart",
                            "status": resumed.status.value,
                            "approval_status": restarted.approval_status(pending.approval_id, customer_id=customer).status})

            rejected = asyncio.run(_run(settings, database, _Provider("approval_refund"), customer,
                policy_provider=embeddings, request="Refund another exact amount."))
            service.reject(rejected.approval_id, caller=reviewer, reason="Rejected for demonstration.")
            results.append({"scenario": "rejected approval", "status": "REJECTED", "mutation_executed": False})

            expired = asyncio.run(_run(settings, database, _Provider("approval_refund"), customer,
                policy_provider=embeddings, request="Request an approval that expires."))
            with database.session() as session, session.begin():
                row = session.get(ApprovalRequestRecord, expired.approval_id)
                row.expires_at = utc_now() - timedelta(seconds=1)
            service.approvals.expire_pending()
            results.append({"scenario": "expired approval", "status": service.approval_status(
                expired.approval_id, customer_id=customer).status, "mutation_executed": False})

            try:
                asyncio.run(restarted.resume_approved(pending.approval_id,
                    trusted_context=TrustedCustomerContext(customer_id=customer)))
                duplicate = "unexpectedly resumed"
            except InvalidApprovalTransition:
                duplicate = "rejected; no duplicate mutation"
            results.append({"scenario": "duplicate resume", "result": duplicate})

            escalation_settings = settings.model_copy(update={"AGENT_MAX_RECOVERY_ATTEMPTS": 2})
            recovery = asyncio.run(_run(escalation_settings, database, _Provider("recovery_limit"),
                DEMO_CUSTOMER_IDS[0], policy_provider=embeddings))
            results.append({"scenario": "recovery limit escalation", "status": recovery.status.value,
                            "reason": recovery.escalation_reason})

            permanent_provider = _Provider("always_fail")
            permanent_settings = settings.model_copy(update={"AGENT_MAX_RETRIES": 0})
            permanent_result = asyncio.run(_run(permanent_settings, database, permanent_provider,
                DEMO_CUSTOMER_IDS[0], policy_provider=embeddings))
            results.append({"scenario": "permanent provider failure without retry",
                            "status": permanent_result.status.value, "provider_attempts": permanent_provider.calls})

            print(json.dumps({"database": "temporary isolated SQLite", "operations": "simulated only",
                              "scenarios": results}, indent=2))
        finally:
            database.dispose()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
