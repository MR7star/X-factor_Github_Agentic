import json
from typing import Literal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, joinedload, selectinload

from backend.app.agent.contracts import AgentError, ExecutionStatus, Objective, ToolObservation
from backend.app.agent.database import DeadlineReached, transaction
from backend.app.agent.state import AgentState
from backend.app.agent.tool_catalog import MUTATION_TOOLS
from backend.app.agent.tool_execution import MutationReceipt
from backend.app.db.session import Database
from backend.app.models import (
    Order, OrderItem, Payment, PaymentStatus, Refund, RefundStatus, Replacement, ReplacementAllocation,
)


TERMINAL_MESSAGES = {
    ExecutionStatus.FAILED: "The requested outcome could not be completed.",
    ExecutionStatus.NEEDS_CLARIFICATION: "Please clarify what you need help with.",
    ExecutionStatus.REQUIRES_APPROVAL: "The proposed operation requires trusted approval.",
    ExecutionStatus.UNRESOLVED: "The requested outcome could not be verified.",
    ExecutionStatus.LIMIT_REACHED: "The run reached an execution limit before verifying the requested outcome.",
    ExecutionStatus.ESCALATED: "This request needs human review before it can continue.",
    ExecutionStatus.CANCELLED: "This execution was cancelled before completion.",
}
CLARIFICATIONS = {
    "order": "What is the order number?",
    "payment": "Which payment should I check?",
    "item": "Which item on the order do you mean?",
    "amount": "What amount are you requesting?",
    "quantity": "How many units are you requesting?",
    "request": "What would you like help with?",
}


def _verify_mutation(session: Session, customer_id: UUID, receipt: MutationReceipt) -> bool:
    action = receipt.grant.request
    if action.operation == "process_refund":
        refund = session.scalar(select(Refund.id).join(Payment).join(Order).where(
            Order.customer_id == customer_id,
            Refund.id == receipt.operation_id,
            Refund.idempotency_key == receipt.grant.key,
            Refund.payment_id == action.resource_id,
            Refund.amount == action.amount,
            Refund.status == RefundStatus.PROCESSED,
            Payment.status.in_((PaymentStatus.REFUNDED, PaymentStatus.PARTIALLY_REFUNDED)),
        ))
        return refund is not None

    replacement = session.scalar(select(Replacement).join(OrderItem).join(Order).where(
        Order.customer_id == customer_id,
        Replacement.id == receipt.operation_id,
        Replacement.idempotency_key == receipt.grant.key,
        Replacement.order_item_id == action.resource_id,
        Replacement.quantity == action.quantity,
    ).options(
        joinedload(Replacement.order_item),
        selectinload(Replacement.allocations).joinedload(ReplacementAllocation.inventory),
    ))
    if replacement is None or sum(row.quantity for row in replacement.allocations) != replacement.quantity:
        return False
    inventory_ids = [row.inventory_id for row in replacement.allocations]
    held_totals = {
        inventory_id: quantity for inventory_id, quantity in session.execute(
            select(ReplacementAllocation.inventory_id, func.sum(ReplacementAllocation.quantity))
            .where(ReplacementAllocation.inventory_id.in_(inventory_ids))
            .group_by(ReplacementAllocation.inventory_id)
        )
    }
    return all(
        row.inventory.product_id == replacement.order_item.product_id
        and row.inventory.quantity_reserved >= held_totals[row.inventory_id]
        for row in replacement.allocations
    )


def _quote(value: object) -> str:
    return json.dumps(str(value), ensure_ascii=True)


def _order_summary(order: dict) -> str:
    return f"Order {_quote(order['order_number'])} is {order['status']} with a total of {order['total_amount']}."


def _render_information(observation: ToolObservation) -> str:
    data = observation.data
    assert data is not None
    match observation.tool:
        case "get_customer_details":
            return f"Your customer account name is {_quote(data['name'])}."
        case "get_customer_orders":
            return " ".join(map(_order_summary, data["orders"])) or "Your account has no recorded orders."
        case "get_order_status":
            return _order_summary(data)
        case "get_order_details":
            items = ", ".join(
                f"{item['quantity']} × {_quote(item['name'])} at {item['unit_price']} each"
                for item in data["items"]
            )
            return _order_summary(data) + (f" Items: {items}." if items else " No items are recorded.")
        case "check_inventory":
            return f"Available inventory for the order item: {data['total_available']} units."
        case "get_payment_details":
            return f"Payment {_quote(data['payment_reference'])} for {data['amount']} is {data['status']}."
        case "get_order_payments":
            payments = ", ".join(f"{payment['amount']} ({payment['status']})" for payment in data["payments"])
            return f"Recorded payments: {payments}." if payments else "This order has no recorded payments."
        case "get_refundable_amount":
            return f"The payment has {data['refundable_amount']} available for a simulated refund."
        case "search_enterprise_policy":
            if data["retrieval_status"] == "no_match":
                return "No active policy evidence matched that question."
            return "Policy evidence: " + "; ".join(
                f"{row['policy_identifier']} v{row['version']} §{row['section_identifier']}"
                for row in data["results"]
            ) + "."
    raise ValueError("Unexpected read tool in the outcome.")


def _render_mutation(receipt: MutationReceipt) -> str:
    action = receipt.grant.request
    if action.operation == "process_refund":
        return f"A simulated refund of {action.amount:.2f} was recorded. Operation ID {receipt.operation_id}."
    return (
        f"Replacement stock was reserved for {action.quantity} unit(s). "
        f"Operation ID {receipt.operation_id}."
    )


def _unverified(state: AgentState, *, failed: bool = False) -> dict:
    return {
        "status": ExecutionStatus.FAILED if failed else ExecutionStatus.UNRESOLVED,
        "errors": [*state["errors"], AgentError(
            code="OUTCOME_NOT_VERIFIED", message="There is insufficient verified evidence for completion.",
        )],
    }


def evaluate(state: AgentState, database: Database) -> dict:
    if state["status"] != ExecutionStatus.RUNNING:
        return {}
    finish = state["finish"]
    assert finish is not None
    if finish.outcome == "clarify":
        return {
            "status": ExecutionStatus.NEEDS_CLARIFICATION,
            "final_response": CLARIFICATIONS[finish.clarification or "request"],
        }

    observations = {item.evidence_id: item for item in state["observations"]}
    failed_mutation = any(item.tool in MUTATION_TOOLS and not item.success for item in observations.values())
    if finish.outcome == "unresolved":
        return {"status": ExecutionStatus.FAILED if failed_mutation else ExecutionStatus.UNRESOLVED}

    ids = tuple(dict.fromkeys(finish.evidence_ids))
    if not ids or any(item not in observations or not observations[item].success for item in ids):
        return _unverified(state, failed=failed_mutation)
    selected = [observations[item] for item in ids]
    if finish.objective == "information":
        if any(item.tool in MUTATION_TOOLS for item in observations.values()):
            return _unverified(state, failed=failed_mutation)
        response = " ".join(map(_render_information, selected))
    else:
        expected: Literal["process_refund", "process_replacement"] = (
            "process_refund" if finish.objective == "refund" else "process_replacement"
        )
        receipts = state["receipts"]
        if any(item.tool != expected or item.evidence_id not in receipts for item in selected):
            return _unverified(state, failed=failed_mutation)
        operations = {receipts[item.evidence_id].operation_id: receipts[item.evidence_id] for item in selected}
        try:
            with transaction(database, state["deadline"]) as session:
                if not all(_verify_mutation(session, state["context"].customer_id, receipt)
                           for receipt in operations.values()):
                    return _unverified(state)
        except DeadlineReached:
            raise
        except SQLAlchemyError:
            return _unverified(state, failed=True)
        response = " ".join(map(_render_mutation, operations.values()))

    cited = []
    source_observations = selected if finish.objective == "information" else state["observations"]
    for observation in source_observations:
        if observation.tool != "search_enterprise_policy" or not observation.success or not observation.data:
            continue
        for row in observation.data.get("results", []):
            citation = f"{row['policy_identifier']} v{row['version']} §{row['section_identifier']}"
            if citation not in cited:
                cited.append(citation)
    if cited and finish.objective != "information":
        response += " Policy basis: " + "; ".join(cited) + "."

    return {
        "status": ExecutionStatus.COMPLETED, "objective": Objective(finish.objective), "final_response": response,
    }
