"""Build authoritative verification requests from persisted checkpoint evidence."""

import json

from backend.app.verification.contracts import VerificationRequest, VerificationType


def requests_for_state(state) -> list[VerificationRequest]:
    finish = state["finish"]
    if finish is None or finish.outcome != "completed":
        return []
    observations = {item.evidence_id: item for item in state["observations"]}
    calls: dict[str, tuple[str, dict]] = {}
    for message in state["messages"]:
        if message.get("role") == "assistant":
            for call in message.get("tool_calls", []):
                function = call.get("function", {})
                try:
                    arguments = json.loads(function.get("arguments", "{}"))
                except (TypeError, json.JSONDecodeError):
                    arguments = {}
                calls[call.get("id", "")] = (function.get("name", ""), arguments)
    selected = []
    for evidence_id in dict.fromkeys(finish.evidence_ids):
        observation = observations.get(evidence_id)
        if observation is None:
            continue
        receipt = state["receipts"].get(evidence_id)
        matched_call = (observation.tool, {})
        for message in state["messages"]:
            if message.get("role") != "tool" or message.get("content") is None:
                continue
            try:
                tool_observation = json.loads(message["content"])
            except (TypeError, json.JSONDecodeError):
                continue
            if tool_observation.get("evidence_id") == evidence_id:
                matched_call = calls.get(message.get("tool_call_id", ""), matched_call)
                break
        _call_name, arguments = matched_call
        policy_refs = [result for candidate in state["observations"]
                       if candidate.tool == "search_enterprise_policy" and candidate.success and candidate.data
                       for result in candidate.data.get("results", [])]
        if receipt is not None:
            grant = receipt.grant
            operation = grant.request
            selected.append(VerificationRequest(
                execution_id=state["execution_id"], customer_id=state["context"].customer_id,
                verification_type=(VerificationType.REFUND if operation.operation == "process_refund"
                                   else VerificationType.REPLACEMENT),
                operation_id=receipt.operation_id, operation=operation.operation,
                resource_id=operation.resource_id, expected_amount=operation.amount,
                expected_quantity=operation.quantity, idempotency_key=grant.key,
                approval_id=grant.approval_id, evidence_id=evidence_id, tool_name=observation.tool,
                observation=observation.data or {}, arguments=arguments, policy_references=policy_refs,
            ))
        elif observation.tool in {"process_refund", "process_replacement"}:
            operation_name = observation.tool
            selected.append(VerificationRequest(
                execution_id=state["execution_id"], customer_id=state["context"].customer_id,
                verification_type=(VerificationType.REFUND if operation_name == "process_refund"
                                   else VerificationType.REPLACEMENT),
                operation=operation_name, evidence_id=evidence_id, tool_name=observation.tool,
                observation=observation.data or {}, arguments=arguments, policy_references=policy_refs,
            ))
        else:
            selected.append(VerificationRequest(
                execution_id=state["execution_id"], customer_id=state["context"].customer_id,
                verification_type=VerificationType.READ_ONLY, evidence_id=evidence_id,
                tool_name=observation.tool, observation=observation.data or {},
                arguments=arguments, policy_references=policy_refs,
            ))
    return selected
