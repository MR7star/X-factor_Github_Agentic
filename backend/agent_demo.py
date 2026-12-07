"""Run a small demonstration against the fictional enterprise records."""

import argparse
import asyncio
import json
import re
from uuid import UUID

from backend.app.agent.contracts import ExecutionStatus, FinishProposal, TrustedCustomerContext
from backend.app.agent.provider import FunctionSpec, ProposedCall, ProviderTurn
from backend.app.agent.service import AgentService
from backend.app.core.config import get_settings
from backend.app.db.session import Database
from backend.seed_demo import DEMO_CUSTOMER_IDS


class DemoProvider:
    """Offline fixture for the CLI demo's order lookup and approval examples."""

    async def decide(
        self, *, messages: list[dict], tools: tuple[FunctionSpec, ...], timeout: float,
    ) -> ProviderTurn:
        last = messages[-1]
        if last["role"] == "tool":
            observation = json.loads(last["content"])
            return ProviderTurn(finish=FinishProposal(
                outcome="completed" if observation["success"] else "unresolved",
                objective="information",
                evidence_ids=[observation["evidence_id"]] if observation["success"] else [],
            ))

        request = last["content"]
        payment = re.search(r"\bDEMO-PAY-[A-Z0-9-]+\b", request, flags=re.IGNORECASE)
        if payment and "refund" in request.lower():
            amount = re.search(r"\b\d+\.\d{2}\b", request)
            if amount:
                return ProviderTurn(calls=(ProposedCall("demo-refund", "process_refund", json.dumps({
                    "payment_reference": payment.group().upper(), "amount": amount.group(),
                })),))
            return ProviderTurn(finish=FinishProposal(outcome="clarify", objective="refund", clarification="amount"))

        order = re.search(r"\bDEMO-ORDER-[A-Z0-9-]+\b", request, flags=re.IGNORECASE)
        if order:
            return ProviderTurn(calls=(ProposedCall("demo-order", "get_order_status", json.dumps({
                "order_number": order.group().upper(),
            })),))
        return ProviderTurn(finish=FinishProposal(outcome="clarify", objective="information", clarification="order"))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("request", help="Natural-language request about the seeded demo data")
    parser.add_argument("--customer-id", type=UUID, required=True, choices=DEMO_CUSTOMER_IDS)
    parser.add_argument("--provider", choices=("fake", "openai"), default="fake")
    args = parser.parse_args()

    settings = get_settings()
    database = Database(settings.DATABASE_URL)
    try:
        provider = DemoProvider() if args.provider == "fake" else None
        agent = AgentService(settings, database, provider)
        result = asyncio.run(agent.run(args.request, trusted_context=TrustedCustomerContext(customer_id=args.customer_id)))
        print(result.model_dump_json(indent=2))
        return int(result.status in (ExecutionStatus.FAILED, ExecutionStatus.LIMIT_REACHED))
    finally:
        database.dispose()


if __name__ == "__main__":
    raise SystemExit(main())
