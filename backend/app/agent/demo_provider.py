"""Deterministic offline provider for read-only, replacement, and refund demos."""
import json
import re

from backend.app.agent.contracts import FinishProposal
from backend.app.agent.provider import ProposedCall, ProviderTurn

_ORDER_NUMBER = re.compile(r"\bDEMO-ORDER-[A-Z0-9-]+\b", re.IGNORECASE)
_QUANTITY = re.compile(r"\b(\d+)\s+(?:units?|items?|products?)\b", re.IGNORECASE)


class DemoProvider:
    """Use current tool evidence to walk through safe, fictional demo scenarios."""

    provider_id = "demo"
    model = "deterministic-demo-v1"

    @staticmethod
    def _call(name: str, args: dict, step: int) -> ProviderTurn:
        return ProviderTurn(calls=(ProposedCall(f"demo-{step}-{name}", name, json.dumps(args)),))

    async def decide(self, *, messages, tools, timeout) -> ProviderTurn:
        request = next((m.get("content", "") for m in messages if m.get("role") == "user"), "")
        lowered = request.lower()
        refund_requested = "refund" in lowered
        replacement_requested = any(word in lowered for word in ("damaged", "defective", "replace", "replacement", "broken"))
        quantity_match = _QUANTITY.search(request)
        quantity = max(1, min(int(quantity_match.group(1)), 100)) if quantity_match else 1

        observations = []
        for message in messages:
            if message.get("role") == "tool":
                try:
                    observations.append(json.loads(message["content"]))
                except (KeyError, json.JSONDecodeError):
                    continue

        successes = [item for item in observations if item.get("success") and item.get("data") is not None]
        mutation = next((item for item in reversed(successes)
                         if item.get("tool") in {"process_refund", "process_replacement"}), None)
        if mutation:
            objective = "refund" if mutation["tool"] == "process_refund" else "replacement"
            return ProviderTurn(finish=FinishProposal(outcome="completed", objective=objective,
                                                       evidence_ids=[mutation["evidence_id"]]))

        order = next((item.get("data") for item in reversed(successes)
                      if item.get("tool") == "get_order_details"), None)
        order_id = order.get("order_id") if order else None
        item = (order.get("items") or [None])[0] if order else None
        order_number = _ORDER_NUMBER.search(request)
        if not successes:
            if order_number:
                return self._call("get_order_details", {"order_number": order_number.group().upper()}, 1)
            return self._call("get_customer_orders", {}, 1)

        last = successes[-1]
        step = len(observations) + 1
        if last["tool"] == "get_customer_orders":
            rows = last["data"].get("orders", [])
            if rows:
                chosen = rows[0]
                if order_number:
                    chosen = next((row for row in rows if row["order_number"].upper() == order_number.group().upper()), chosen)
                return self._call("get_order_details", {"order_id": chosen["order_id"]}, step)
            return ProviderTurn(finish=FinishProposal(outcome="unresolved", objective="information"))

        if last["tool"] == "get_order_details":
            if order is None or not item:
                return ProviderTurn(finish=FinishProposal(outcome="unresolved", objective="information"))
            if refund_requested:
                return self._call("get_order_payments", {"order_id": order_id}, step)
            if replacement_requested:
                return self._call("search_enterprise_policy", {
                    "query": "damaged defective replacement eligibility inventory stock quantity",
                    "category": "replacement", "result_count": 5,
                }, step)
            return ProviderTurn(finish=FinishProposal(outcome="completed", objective="information",
                                                       evidence_ids=[last["evidence_id"]]))

        if last["tool"] == "search_enterprise_policy":
            retrieval = last["data"].get("retrieval_status") if last.get("data") else "unavailable"
            category = last["data"].get("results", [{}])[0].get("policy_identifier") if last.get("data") else None
            if retrieval != "matched":
                return ProviderTurn(finish=FinishProposal(outcome="unresolved", objective="information"))
            if category == "DEMO-REFUND-001":
                refundable = next((row["data"] for row in reversed(successes)
                                   if row["tool"] == "get_refundable_amount"), None)
                if not refundable:
                    return ProviderTurn(finish=FinishProposal(outcome="unresolved", objective="refund"))
                return self._call("process_refund", {"payment_id": refundable["payment_id"],
                    "amount": refundable["refundable_amount"]}, step)
            if not order_id or not item:
                return ProviderTurn(finish=FinishProposal(outcome="unresolved", objective="replacement"))
            return self._call("check_inventory", {"order_id": order_id,
                "order_item_id": item["order_item_id"]}, step)

        if last["tool"] == "check_inventory":
            if not replacement_requested or not order_id or not item:
                return ProviderTurn(finish=FinishProposal(outcome="unresolved", objective="replacement"))
            if last["data"].get("total_available", 0) >= quantity:
                return self._call("process_replacement", {"order_id": order_id,
                    "order_item_id": item["order_item_id"], "quantity": quantity}, step)
            return self._call("get_order_payments", {"order_id": order_id}, step)

        if last["tool"] == "get_order_payments":
            payments = last["data"].get("payments", [])
            if payments:
                return self._call("get_refundable_amount", {"payment_id": payments[0]["payment_id"]}, step)
            return ProviderTurn(finish=FinishProposal(outcome="unresolved", objective="refund"))

        if last["tool"] == "get_refundable_amount":
            return self._call("search_enterprise_policy", {
                "query": "refund eligibility captured payment refundable balance approval",
                "category": "refund", "result_count": 5,
            }, step)

        return ProviderTurn(finish=FinishProposal(outcome="unresolved", objective="information"))
