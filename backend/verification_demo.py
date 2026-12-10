"""Run offline Stage 7 verification, replay, and audit demonstrations."""

import argparse
import asyncio
import json
from decimal import Decimal
from pathlib import Path
import tempfile
from uuid import UUID, uuid4

from alembic import command
from alembic.config import Config
from sqlalchemy import select

from backend.app.agent.approvals import TrustedApproverContext
from backend.app.agent.contracts import (
    ExecutionStatus, FinishProposal, RefundApproval, ReplacementApproval, ToolObservation,
    TrustedCustomerContext,
)
from backend.app.agent.provider import FunctionSpec, ProposedCall, ProviderTurn
from backend.app.agent.service import AgentService
from backend.app.agent.tool_execution import ToolExecution, ToolExecutor
from backend.app.audit.contracts import TrustedAuditCaller
from backend.app.audit.service import AuditQueryService
from backend.app.core.config import Settings
from backend.app.db.session import Database
from backend.app.models import Order, OrderItem, Payment, Refund, Replacement, ReplacementAllocation
from backend.app.policy.embeddings import FakeEmbeddingProvider
from backend.app.policy.index import PolicyVectorIndex
from backend.app.policy.ingestion import ingest_directory
from backend.seed_demo import DEMO_CUSTOMER_IDS, seed_demo
from backend.app.verification.contracts import VerificationOutcome, VerificationRequest, VerificationStatus, VerificationType
from backend.app.verification.registry import VerificationRegistry
from backend.app.verification.service import VerificationService


RIVER, AVERY = DEMO_CUSTOMER_IDS


class _Provider:
    def __init__(self, operation: str, *, item_id: UUID | None = None, amount: str = "1.00") -> None:
        self.operation = operation
        self.item_id = item_id
        self.amount = amount

    async def decide(self, *, messages: list[dict], tools: tuple[FunctionSpec, ...], timeout: float) -> ProviderTurn:
        observations = []
        for message in messages:
            if message.get("role") == "tool":
                try:
                    observations.append(json.loads(message["content"]))
                except (KeyError, json.JSONDecodeError):
                    pass
        mutation_name = "process_refund" if self.operation == "refund" else "process_replacement"
        successful = next((row for row in observations if row.get("tool") == mutation_name and row.get("success")), None)
        if successful:
            return ProviderTurn(finish=FinishProposal(
                outcome="completed", objective=self.operation, evidence_ids=[successful["evidence_id"]],
            ))
        if any(row.get("tool") == mutation_name for row in observations):
            # Also declares success after the fake executor response in the false-success case.
            return ProviderTurn(finish=FinishProposal(
                outcome="completed", objective=self.operation,
                evidence_ids=[next(row["evidence_id"] for row in observations if row.get("tool") == mutation_name)],
            ))
        policy_id = "DEMO-REFUND-001" if self.operation == "refund" else "DEMO-REPLACE-001"
        has_policy = any(
            row.get("tool") == "search_enterprise_policy" and row.get("success")
            and any(ref.get("policy_identifier") == policy_id for ref in (row.get("data") or {}).get("results", []))
            for row in observations
        )
        if not has_policy:
            category = self.operation
            query = "refund captured balance partial full eligibility" if category == "refund" else "replacement delivered quantity inventory"
            return ProviderTurn(calls=(ProposedCall("policy", "search_enterprise_policy", json.dumps({
                "query": query, "category": category, "result_count": 5,
            })),))
        arguments = ({"payment_reference": "DEMO-PAY-REFUND", "amount": self.amount}
                     if self.operation == "refund" else
                     {"order_number": "DEMO-ORDER-REPLACE", "order_item_id": str(self.item_id), "quantity": 1})
        return ProviderTurn(calls=(ProposedCall(mutation_name, mutation_name, json.dumps(arguments)),))


class _FalseSuccessExecutor:
    def __init__(self, delegate: ToolExecutor) -> None:
        self.delegate = delegate
        self.database = delegate.database

    def customer_exists(self, *args, **kwargs):
        return self.delegate.customer_exists(*args, **kwargs)

    def execute(self, call, context, evidence_id, failures, deadline, *, observations=None):
        if call.proposal.name == "process_refund":
            return ToolExecution(ToolObservation(
                evidence_id=evidence_id, tool="process_refund", success=True,
                data={"operation_id": str(uuid4()), "amount": "1.00", "simulated": True},
            ), signature=call.signature)
        return self.delegate.execute(call, context, evidence_id, failures, deadline, observations=observations)


def _request_for_refund(database: Database, result, approval: RefundApproval) -> VerificationRequest:
    with database.session() as session:
        operation_id = session.scalar(select(Refund.id).where(
            Refund.idempotency_key == f"xfactor-agent-refund-{approval.approval_id.hex}",
        ))
    return VerificationRequest(
        execution_id=result.execution_id, customer_id=AVERY, verification_type=VerificationType.REFUND,
        operation_id=operation_id, operation="process_refund", resource_id=approval.payment_id,
        expected_amount=approval.amount, idempotency_key=f"xfactor-agent-refund-{approval.approval_id.hex}",
        approval_id=approval.approval_id,
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--keep-temp", action="store_true", help="Retain and print the temporary database directory.")
    args = parser.parse_args()
    repo = Path(__file__).resolve().parents[1]
    temporary = tempfile.TemporaryDirectory(prefix="xfactor-verification-demo-")
    root = Path(temporary.name)
    url = f"sqlite:///{(root / 'verification.db').as_posix()}"
    config = Config(str(repo / "alembic.ini"))
    config.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
    command.upgrade(config, "head")
    database = Database(url)
    embeddings = FakeEmbeddingProvider()
    index_root = root / "policy-index"
    settings = Settings(_env_file=None, DATABASE_URL=url, OPENAI_API_KEY=None,
                        POLICY_INDEX_DIRECTORY=str(index_root), AGENT_MAX_RETRIES=1)
    try:
        with database.session() as session:
            seed_demo(session)
            with session.begin():
                ingest_directory(session, repo / "backend" / "policies", embeddings)
        with database.session() as session:
            PolicyVectorIndex(index_root, embeddings).rebuild(session)
            payment_id = session.scalar(select(Payment.id).where(Payment.payment_reference == "DEMO-PAY-REFUND"))
            item_id = session.scalar(select(OrderItem.id).join(Order).where(Order.order_number == "DEMO-ORDER-REPLACE"))

        refund_approval = RefundApproval(approval_id=uuid4(), payment_id=payment_id, amount=Decimal("1.00"))
        refund_context = TrustedCustomerContext(customer_id=AVERY, refund_approvals=(refund_approval,))
        refund_result = asyncio.run(AgentService(
            settings, database, _Provider("refund"), policy_provider=embeddings,
        ).run("Record a simulated refund of 1.00", trusted_context=refund_context))

        replacement_approval = ReplacementApproval(approval_id=uuid4(), order_item_id=item_id, quantity=1)
        replacement_context = TrustedCustomerContext(customer_id=RIVER, replacement_approvals=(replacement_approval,))
        replacement_result = asyncio.run(AgentService(
            settings, database, _Provider("replacement", item_id=item_id), policy_provider=embeddings,
        ).run("Reserve a simulated replacement", trusted_context=replacement_context))

        false_context = TrustedCustomerContext(customer_id=AVERY, refund_approvals=(
            RefundApproval(approval_id=uuid4(), payment_id=payment_id, amount=Decimal("1.00")),
        ))
        delegate = ToolExecutor(database, settings=settings, policy_provider=embeddings)
        false_result = asyncio.run(AgentService(
            settings, database, _Provider("refund"), policy_provider=embeddings,
            tool_executor=_FalseSuccessExecutor(delegate),
        ).run("Record a simulated refund", trusted_context=false_context))

        refund_request = _request_for_refund(database, refund_result, refund_approval)
        with database.session() as session, session.begin():
            session.get(Refund, refund_request.operation_id).amount = Decimal("0.99")
        wrong_amount = VerificationService(database).verify([refund_request])[0]

        with database.session() as session:
            replacement_id = session.scalar(select(Replacement.id).where(
                Replacement.idempotency_key == f"xfactor-agent-replacement-{replacement_approval.approval_id.hex}",
            ))
            replacement = session.get(Replacement, replacement_id)
        with database.session() as session, session.begin():
            for allocation in list(session.scalars(select(ReplacementAllocation).where(
                ReplacementAllocation.replacement_id == replacement.id,
            ))):
                session.delete(allocation)
        damaged_request = VerificationRequest(
            execution_id=replacement_result.execution_id, customer_id=RIVER,
            verification_type=VerificationType.REPLACEMENT, operation_id=replacement_id,
            operation="process_replacement", resource_id=item_id, expected_quantity=1,
            idempotency_key=f"xfactor-agent-replacement-{replacement_approval.approval_id.hex}",
            approval_id=replacement_approval.approval_id,
        )
        incomplete = VerificationService(database).verify([damaged_request])[0]

        inconclusive_registry = VerificationRegistry()
        inconclusive_registry.register(VerificationType.REFUND, lambda _session, request: VerificationOutcome(
            verification_type=request.verification_type, status=VerificationStatus.INCONCLUSIVE,
            operation_id=request.operation_id, reason_code="SIMULATED_TEMPORARY_FAILURE",
        ))
        inconclusive = VerificationService(database, registry=inconclusive_registry, max_retries=1).verify([refund_request])[0]

        # Crash after commit but before the tool-result checkpoint, then recover in a fresh service instance.
        replay_approval = RefundApproval(approval_id=uuid4(), payment_id=payment_id, amount=Decimal("1.00"))
        replay_context = TrustedCustomerContext(customer_id=AVERY, refund_approvals=(replay_approval,))
        replay_service = AgentService(settings, database, _Provider("refund"), policy_provider=embeddings)
        captured_ids = []
        create = replay_service.repository.create
        def capture(state, *, remaining_seconds):
            captured_ids.append(state["execution_id"])
            return create(state, remaining_seconds=remaining_seconds)
        replay_service.repository.create = capture
        save = replay_service.repository.save
        crashed = False
        def fail_after_commit(state, *, step, remaining_seconds):
            nonlocal crashed
            if step == "tool_result:process_refund" and not crashed:
                crashed = True
                raise RuntimeError("simulated process restart")
            return save(state, step=step, remaining_seconds=remaining_seconds)
        replay_service.repository.save = fail_after_commit
        try:
            asyncio.run(replay_service.run("Record a simulated refund", trusted_context=replay_context))
        except RuntimeError as exc:
            if str(exc) != "simulated process restart":
                raise
        recovered = asyncio.run(AgentService(
            settings, database, _Provider("refund"), policy_provider=embeddings,
        ).recover_interrupted(captured_ids[0], trusted_context=replay_context))

        history = AuditQueryService(database).get_execution_history(
            refund_result.execution_id, caller=TrustedAuditCaller(customer_id=AVERY),
        )
        report = {
            "successful_simulated_refund": {"status": refund_result.status.value,
                                            "verification": refund_result.verification_results[0]["status"]},
            "successful_replacement_reservation": {"status": replacement_result.status.value,
                                                   "verification": replacement_result.verification_results[0]["status"]},
            "false_tool_success": {"status": false_result.status.value, "completed": false_result.status == ExecutionStatus.COMPLETED},
            "incorrect_refund_amount": {"status": wrong_amount.status.value, "reason": wrong_amount.reason_code},
            "incomplete_replacement_allocation": {"status": incomplete.status.value, "reason": incomplete.reason_code},
            "temporary_verification_failure": {"status": inconclusive.status.value,
                                                "attempts": inconclusive.attempt_number},
            "restart_recovery": {"status": recovered.status.value, "verified": recovered.verification_results[0]["status"]},
            "audit_timeline": [{"sequence": event.sequence_number, "type": event.event_type}
                               for event in history.timeline] if history else [],
            "note": "Refund and replacement operations are simulated records; no external money or shipment is created.",
        }
        print(json.dumps(report, indent=2, default=str))
        return int(any((refund_result.status != ExecutionStatus.COMPLETED,
                        replacement_result.status != ExecutionStatus.COMPLETED,
                        false_result.status == ExecutionStatus.COMPLETED,
                        wrong_amount.status != VerificationStatus.FAILED,
                        incomplete.status != VerificationStatus.FAILED,
                        inconclusive.status != VerificationStatus.INCONCLUSIVE,
                        recovered.status != ExecutionStatus.COMPLETED)))
    finally:
        database.dispose()
        if args.keep_temp:
            print(f"Temporary demo data retained at {root}")
            temporary.cleanup = lambda: None
        else:
            temporary.cleanup()


if __name__ == "__main__":
    raise SystemExit(main())
