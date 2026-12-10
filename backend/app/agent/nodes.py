import asyncio
import random
import re
from uuid import uuid4

from pydantic import TypeAdapter, ValidationError

from backend.app.agent.contracts import (
    AgentError, CustomerRequest, ExecutionEvent, ExecutionStatus, FinishProposal, Objective,
    TrustedCustomerContext,
)
from backend.app.agent.database import DeadlineReached, remaining_time
from backend.app.agent.instructions import SYSTEM_INSTRUCTIONS
from backend.app.agent.outcomes import TERMINAL_MESSAGES, evaluate
from backend.app.agent.provider import ModelProvider, ProposedCall, ProviderError, ProviderTurn
from backend.app.agent.state import AgentState
from backend.app.agent.tool_catalog import MUTATION_TOOLS, TOOL_SPECS
from backend.app.agent.tool_execution import REPEATED_FAILURE, ToolExecutor, prepare_call
from backend.app.core.config import Settings
from backend.app.agent.persistence import ExecutionRepository
from backend.app.agent.recovery import FailureCategory, RecoveryAction, RetryPolicy, classify_failure, retry_async
from backend.app.verification.contracts import VerificationStatus
from backend.app.verification.service import VerificationService
from backend.app.verification.reconciliation import requests_for_state
from backend.app.audit.service import AuditService
from time import monotonic


REQUEST_CONTRACT = TypeAdapter(CustomerRequest)
TIME_LIMIT_ERROR = AgentError(code="TIME_LIMIT", message="The execution deadline elapsed.")
CALL_ID = re.compile(r"[A-Za-z0-9_-]{1,128}")
FUNCTION_NAME = re.compile(r"[A-Za-z0-9_-]{1,64}")

PROVIDER_MESSAGES = {
    "OPENAI_NOT_CONFIGURED": "An OpenAI API key is required for the configured provider.",
    "GEMINI_NOT_CONFIGURED": "A Gemini API key is required for the configured provider.",
    "GEMINI_AUTH_ERROR": "Gemini rejected the configured credentials or permissions.",
    "GEMINI_MODEL_UNAVAILABLE": "The configured Gemini model is unavailable to this project.",
    "GEMINI_QUOTA_EXHAUSTED": "Gemini quota is exhausted for this project.",
    "GEMINI_RATE_LIMITED": "Gemini is temporarily rate limited; retry later.",
    "GEMINI_INVALID_REQUEST": "Gemini rejected the configured request.",
    "GEMINI_SAFETY_BLOCKED": "Gemini blocked the request under its safety settings.",
    "GEMINI_UNAVAILABLE": "Gemini is temporarily unavailable.",
    "PROVIDER_ERROR": "The model provider could not complete the request.",
    "PROVIDER_TIMEOUT": "The model provider timed out.",
    "INVALID_PROVIDER_RESPONSE": "The model provider returned an invalid decision.",
}


def _terminal(state: AgentState, status: ExecutionStatus, code: str, message: str) -> dict:
    return {"status": status, "errors": [*state["errors"], AgentError(code=code, message=message)]}


def _time_limit(state: AgentState) -> dict:
    return {"status": ExecutionStatus.LIMIT_REACHED, "errors": [*state["errors"], TIME_LIMIT_ERROR]}


class AgentNodes:
    def __init__(self, settings: Settings, provider: ModelProvider, executor: ToolExecutor,
                 repository: ExecutionRepository | None = None, *, sleep=asyncio.sleep, jitter=None) -> None:
        self.settings = settings
        self.provider = provider
        self.executor = executor
        self.repository = repository
        self.sleep = sleep
        self.jitter = jitter or (lambda: random.uniform(0.0, 0.1))

    def validate_request(self, state: AgentState) -> dict:
        try:
            request = REQUEST_CONTRACT.validate_python(state["customer_request"], strict=True)
        except ValidationError:
            return _terminal(
                state, ExecutionStatus.NEEDS_CLARIFICATION, "INVALID_REQUEST", "Enter a request of 1 to 4,000 characters.",
            )
        if not isinstance(state["context"], TrustedCustomerContext):
            return _terminal(state, ExecutionStatus.FAILED, "INVALID_CONTEXT", "Trusted customer context is invalid.")
        try:
            context = TrustedCustomerContext.model_validate(state["context"])
        except ValidationError:
            return _terminal(state, ExecutionStatus.FAILED, "INVALID_CONTEXT", "Trusted customer context is invalid.")
        try:
            exists = self.executor.customer_exists(context.customer_id, state["deadline"])
        except DeadlineReached:
            return _time_limit(state)
        except Exception:
            return _terminal(state, ExecutionStatus.FAILED, "DATABASE_ERROR", "The customer could not be verified.")
        if not exists:
            return _terminal(state, ExecutionStatus.FAILED, "CUSTOMER_UNAVAILABLE", "The trusted customer is unavailable.")
        if state["messages"]:
            return {}
        return {
            "customer_request": request, "context": context,
            "messages": [
                {"role": "system", "content": SYSTEM_INSTRUCTIONS},
                {"role": "user", "content": request},
            ],
            "history": [ExecutionEvent(step="validation", summary="Request and trusted customer verified.")],
        }

    async def decide(self, state: AgentState) -> dict:
        if state["iterations"] >= self.settings.AGENT_MAX_ITERATIONS:
            return _terminal(state, ExecutionStatus.LIMIT_REACHED, "ITERATION_LIMIT", "The model iteration budget was exhausted.")
        try:
            timeout = remaining_time(state["deadline"])
        except DeadlineReached:
            return _time_limit(state)

        iterations = state["iterations"] + 1
        retries_used = 0

        def note_retry() -> None:
            nonlocal retries_used
            retries_used += 1
        try:
            async with asyncio.timeout(timeout):
                turn, retries_used = await retry_async(
                    lambda: self.provider.decide(messages=state["messages"], tools=TOOL_SPECS, timeout=remaining_time(state["deadline"])),
                    policy=RetryPolicy(self.settings.AGENT_MAX_RETRIES,
                                       self.settings.AGENT_RETRY_BASE_DELAY_SECONDS,
                                       self.settings.AGENT_RETRY_MAX_DELAY_SECONDS),
                    deadline=state["deadline"], retryable=lambda exc: classify_failure(exc).retryable,
                    sleep=self.sleep, jitter=self.jitter, on_retry=note_retry,
                )
            remaining_time(state["deadline"])
            if not isinstance(turn, ProviderTurn) or bool(turn.calls) == (turn.finish is not None):
                raise ProviderError("INVALID_PROVIDER_RESPONSE")
            finish = FinishProposal.model_validate(turn.finish) if turn.finish is not None else None
        except (TimeoutError, DeadlineReached):
            return {
                **_time_limit(state), "iterations": iterations,
                "retry_count": state["retry_count"] + retries_used,
                "retry_counts": {**state["retry_counts"], "provider":
                                 state["retry_counts"].get("provider", 0) + retries_used},
            }
        except ProviderError as exc:
            code = exc.code if exc.code in PROVIDER_MESSAGES else "PROVIDER_ERROR"
            classification = classify_failure(exc)
            return {
                **_terminal(state, ExecutionStatus.FAILED if code in {"OPENAI_NOT_CONFIGURED", "PROVIDER_TIMEOUT"}
                            else ExecutionStatus.ESCALATED, code, PROVIDER_MESSAGES[code]),
                "iterations": iterations, "retry_count": state["retry_count"] + retries_used,
                "retry_counts": {**state["retry_counts"], "provider":
                                 state["retry_counts"].get("provider", 0) + retries_used},
                "recovery_attempts": state["recovery_attempts"] + 1,
                "classifications": [*state["classifications"], {
                    "category": classification.category.value, "action": RecoveryAction.ESCALATE.value,
                    "retryable": classification.retryable, "reason": classification.safe_reason,
                }], "escalation_reason": code,
            }
        except ValidationError:
            return {**_terminal(
                state, ExecutionStatus.FAILED, "INVALID_PROVIDER_RESPONSE", PROVIDER_MESSAGES["INVALID_PROVIDER_RESPONSE"],
            ), "iterations": iterations}
        except Exception:
            return {**_terminal(
                state, ExecutionStatus.FAILED, "PROVIDER_ERROR", PROVIDER_MESSAGES["PROVIDER_ERROR"],
            ), "iterations": iterations}

        summary = "Model proposed an outcome for evaluation." if finish else f"Model proposed {len(turn.calls)} tool call(s)."
        return {
            "iterations": iterations, "proposed_calls": turn.calls, "finish": finish,
            "retry_count": state["retry_count"] + retries_used,
            "retry_counts": {**state["retry_counts"], "provider": state["retry_counts"].get("provider", 0) + retries_used},
            "history": [*state["history"], ExecutionEvent(step="decision", summary=summary)],
        }

    def validate_calls(self, state: AgentState) -> dict:
        try:
            remaining_time(state["deadline"])
        except DeadlineReached:
            return _time_limit(state)
        calls = state["proposed_calls"]
        if state["tool_calls"] + len(calls) > self.settings.AGENT_MAX_TOOL_CALLS:
            return _terminal(state, ExecutionStatus.LIMIT_REACHED, "TOOL_CALL_LIMIT", "The proposed calls exceed the tool budget.")
        seen = {message["tool_call_id"] for message in state["messages"] if message["role"] == "tool"}
        for call in calls:
            if (
                not isinstance(call, ProposedCall)
                or not isinstance(call.call_id, str) or not CALL_ID.fullmatch(call.call_id)
                or not isinstance(call.name, str) or not FUNCTION_NAME.fullmatch(call.name)
                or not isinstance(call.arguments, str) or call.call_id in seen
            ):
                return _terminal(state, ExecutionStatus.FAILED, "INVALID_PROVIDER_RESPONSE", "A proposed tool call was malformed.")
            seen.add(call.call_id)
        prepared = tuple(map(prepare_call, calls))
        if self.repository:
            audit = AuditService(self.executor.database)
            for index, call in enumerate(calls):
                audit.append(
                    execution_id=state["execution_id"], event_type="TOOL_PROPOSED", actor_category="agent",
                    event_key=f"tool-proposed:{state['iterations']}:{index}",
                    metadata={"tool": call.name, "call_id": call.call_id},
                )
        if self.repository:
            checkpoint = dict(state)
            checkpoint.update({"prepared_calls": prepared})
            self.repository.save(checkpoint, step="validate_calls",
                                 remaining_seconds=max(0.0, state["deadline"] - monotonic()))
        return {"prepared_calls": prepared}

    async def execute_tools(self, state: AgentState) -> dict:
        observations = state["observations"].copy()
        receipts = state["receipts"].copy()
        history = state["history"].copy()
        errors = state["errors"].copy()
        failures = state["failures"].copy()
        tool_calls = state["tool_calls"]
        retry_count = state["retry_count"]
        retry_counts = state["retry_counts"].copy()
        objective = state["objective"]
        status = ExecutionStatus.RUNNING
        approval_request = None
        pending_index = state["pending_call_index"]
        messages = state["messages"].copy()
        retry_policy = RetryPolicy(self.settings.AGENT_MAX_RETRIES,
                                   self.settings.AGENT_RETRY_BASE_DELAY_SECONDS,
                                   self.settings.AGENT_RETRY_MAX_DELAY_SECONDS)
        for index in range(pending_index, len(state["prepared_calls"])):
            call = state["prepared_calls"][index]
            name = call.proposal.name
            if name in MUTATION_TOOLS:
                objective = Objective.REFUND if name == "process_refund" else Objective.REPLACEMENT
            elif objective == Objective.UNDERSTAND_REQUEST:
                objective = Objective.INFORMATION
            retry_number = 0
            reconciliation_attempted = False
            result = None
            effective_id = call.proposal.call_id
            used_ids = {
                entry.get("id") for message in messages if message.get("role") == "assistant"
                for entry in message.get("tool_calls", [])
            }
            if effective_id in used_ids:
                effective_id = f"resume_{uuid4().hex}"
            while True:
                if tool_calls >= self.settings.AGENT_MAX_TOOL_CALLS:
                    status = ExecutionStatus.LIMIT_REACHED
                    errors.append(AgentError(code="TOOL_CALL_LIMIT", message="The tool-call budget was exhausted during recovery."))
                    break
                tool_calls += 1
                before = dict(state)
                before.update({
                    "objective": objective, "messages": messages, "observations": observations,
                    "receipts": receipts, "failures": failures, "history": history, "errors": errors,
                    "tool_calls": tool_calls, "retry_count": retry_count, "retry_counts": retry_counts,
                    "pending_call_index": index, "status": ExecutionStatus.RUNNING,
                })
                if self.repository:
                    self.repository.save(before, step=f"tool:{name}",
                                         remaining_seconds=max(0.0, state["deadline"] - monotonic()))
                try:
                    if self.repository and name in MUTATION_TOOLS:
                        AuditService(self.executor.database).append(
                            execution_id=state["execution_id"], event_type="OPERATION_ATTEMPTED",
                            actor_category="agent", event_key=f"operation-attempt:{tool_calls}",
                            metadata={"operation": name, "evidence_id": f"e{tool_calls}"},
                        )
                    result = self.executor.execute(
                        call, state["context"], f"e{tool_calls}", failures, state["deadline"],
                        observations=observations,
                    )
                except DeadlineReached:
                    status = ExecutionStatus.LIMIT_REACHED
                    errors.append(TIME_LIMIT_ERROR)
                    break
                except Exception:
                    if name in MUTATION_TOOLS and not reconciliation_attempted:
                        # Re-enter the same Stage 3 operation once with the same approval-derived key.
                        # Its idempotency lookup reconciles a commit whose response was lost.
                        reconciliation_attempted = True
                        retry_number += 1
                        retry_count += 1
                        if self.repository:
                            AuditService(self.executor.database).append(
                                execution_id=state["execution_id"], event_type="RECOVERY_ATTEMPTED",
                                actor_category="system", event_key=f"reconcile:{tool_calls}:{retry_number}",
                                metadata={"operation": name, "mode": "idempotent_reconciliation"},
                            )
                        retry_counts[call.signature] = retry_counts.get(call.signature, 0) + 1
                        history.append(ExecutionEvent(step="reconcile", summary="Rechecking the same idempotent operation after an uncertain response."))
                        remaining = max(0.0, state["deadline"] - monotonic())
                        if self.repository:
                            checkpoint = dict(state)
                            checkpoint.update({
                                "messages": messages, "observations": observations, "history": history,
                                "errors": errors, "failures": failures, "objective": objective,
                                "tool_calls": tool_calls, "retry_count": retry_count,
                                "retry_counts": retry_counts, "pending_call_index": index,
                            })
                            self.repository.save(checkpoint, step=f"reconcile:{name}", remaining_seconds=remaining)
                        continue
                    status = ExecutionStatus.ESCALATED
                    errors.append(AgentError(code="UNKNOWN_OPERATION_OUTCOME",
                                             message="The operation outcome could not be reconciled safely."))
                    break
                observation = result.observation
                classification = classify_failure(observation.error) if observation.error else None
                if (classification and classification.retryable
                        and retry_number < self.settings.AGENT_MAX_RETRIES):
                    retry_number += 1
                    retry_count += 1
                    retry_counts[call.signature] = retry_counts.get(call.signature, 0) + 1
                    delay = retry_policy.delay(retry_number, self.jitter())
                    remaining = state["deadline"] - monotonic()
                    if remaining <= 0 or delay >= remaining:
                        status = ExecutionStatus.LIMIT_REACHED
                        errors.append(TIME_LIMIT_ERROR)
                        break
                    history.append(ExecutionEvent(step="retry", summary=f"Retrying {name} after a classified transient failure."))
                    if self.repository:
                        AuditService(self.executor.database).append(
                            execution_id=state["execution_id"], event_type="RETRY_SCHEDULED",
                            actor_category="system", event_key=f"retry:{tool_calls}:{retry_number}",
                            metadata={"tool": name, "attempt": retry_number},
                        )
                    retry_state = dict(state)
                    retry_state.update({
                        "messages": messages, "observations": observations, "history": history,
                        "errors": errors, "failures": failures, "objective": objective,
                        "tool_calls": tool_calls, "retry_count": retry_count, "retry_counts": retry_counts,
                        "pending_call_index": index, "status": ExecutionStatus.RUNNING,
                    })
                    if self.repository:
                        self.repository.save(retry_state, step=f"retry:{name}", remaining_seconds=remaining)
                    await self.sleep(delay)
                    continue
                break
            if status != ExecutionStatus.RUNNING:
                break
            assert result is not None
            observation = result.observation
            if self.repository:
                if name in MUTATION_TOOLS:
                    audit_type = "TOOL_AUTHORIZED" if observation.success else "TOOL_REJECTED"
                    AuditService(self.executor.database).append(
                        execution_id=state["execution_id"], event_type=audit_type,
                        actor_category="system", operation_id=result.receipt.operation_id if result.receipt else None,
                        event_key=f"tool-authorization:{observation.evidence_id}",
                        metadata={"tool": name, "success": observation.success,
                                  "error_code": observation.error.code if observation.error else None},
                    )
                metadata = {"tool": observation.tool, "evidence_id": observation.evidence_id,
                            "success": observation.success}
                if observation.error:
                    metadata["error_code"] = observation.error.code
                elif observation.tool == "search_enterprise_policy" and observation.data:
                    metadata["policy_references"] = [
                        {key: row[key] for key in ("policy_identifier", "version", "section_identifier", "chunk_identifier")
                         if key in row}
                        for row in observation.data.get("results", [])
                    ]
                AuditService(self.executor.database).append(
                    execution_id=state["execution_id"],
                    event_type=("POLICY_EVIDENCE_RETRIEVED" if observation.tool == "search_enterprise_policy"
                                and observation.success else "TOOL_RESULT"),
                    actor_category="tool", correlation_id=state["execution_id"],
                    operation_id=result.receipt.operation_id if result.receipt else None,
                    event_key=f"tool-result:{observation.evidence_id}", metadata=metadata,
                )
            observations.append(observation)
            if result.receipt is not None:
                receipts[observation.evidence_id] = result.receipt
            if observation.error is not None:
                errors.append(observation.error)
                if observation.error.code != "APPROVAL_REQUIRED":
                    failures.update((call.signature, result.signature))
                    if name == "process_refund":
                        grant_ids = [grant.approval_id for grant in state["context"].refund_approvals]
                    elif name == "process_replacement":
                        grant_ids = [grant.approval_id for grant in state["context"].replacement_approvals]
                    else:
                        grant_ids = []
                    if grant_ids:
                        from backend.app.agent.approvals import ApprovalService
                        for grant_id in grant_ids:
                            ApprovalService(self.executor.database).invalidate_approved(
                                grant_id, execution_id=state["execution_id"],
                                reason=f"Approved operation failed revalidation: {observation.error.code}",
                            )
            outcome = "returned a result" if observation.success else f"returned {observation.error.code}"
            history.append(ExecutionEvent(step="tool", summary=f"{observation.tool} {outcome}."))
            assistant_call = {
                "id": effective_id, "type": "function",
                "function": {
                    "name": name,
                    "arguments": call.proposal.arguments if len(call.proposal.arguments) <= 4096 else "{}",
                },
            }
            assistant_message = {"role": "assistant", "tool_calls": [assistant_call]}
            if call.proposal.provider_metadata:
                assistant_message["gemini_parts"] = call.proposal.provider_metadata
            messages = [*messages, assistant_message, {
                "role": "tool", "tool_call_id": effective_id, "content": observation.model_dump_json(),
            }]
            pending_index = index
            if result.approval_request is not None:
                approval_request = result.approval_request
                status = ExecutionStatus.REQUIRES_APPROVAL
                pending_index = index
                break
            if observation.error is not None and observation.error.code == REPEATED_FAILURE.code:
                status = ExecutionStatus.UNRESOLVED
                errors.append(AgentError(code="RECOVERY_LOOP", message="A repeated unsuccessful action was blocked."))
                pending_index = index + 1
                break
            pending_index = index + 1
            after = dict(state)
            after.update({
                "objective": objective, "messages": messages, "observations": observations,
                "receipts": receipts, "failures": failures, "history": history, "errors": errors,
                "tool_calls": tool_calls, "retry_count": retry_count, "retry_counts": retry_counts,
                "pending_call_index": pending_index, "status": status,
            })
            if self.repository:
                self.repository.save(after, step=f"tool_result:{name}",
                                     remaining_seconds=max(0.0, state["deadline"] - monotonic()))
        if status == ExecutionStatus.RUNNING and pending_index >= len(state["prepared_calls"]):
            pending_index = 0
            clear = dict(state)
            clear.update({"proposed_calls": (), "prepared_calls": (), "pending_call_index": 0,
                          "messages": messages, "observations": observations, "receipts": receipts,
                          "failures": failures, "history": history, "errors": errors,
                          "objective": objective, "tool_calls": tool_calls, "retry_count": retry_count,
                          "retry_counts": retry_counts, "status": status})
            if self.repository:
                self.repository.save(clear, step="tools_complete",
                                     remaining_seconds=max(0.0, state["deadline"] - monotonic()))
        return {
            "messages": messages, "observations": observations, "receipts": receipts, "history": history,
            "failures": failures, "tool_calls": tool_calls, "errors": errors, "objective": objective,
            "retry_count": retry_count, "retry_counts": retry_counts,
            "pending_call_index": pending_index,
            "proposed_calls": () if status == ExecutionStatus.RUNNING else state["proposed_calls"],
            "prepared_calls": () if status == ExecutionStatus.RUNNING else state["prepared_calls"],
            "status": status, "approval_request": approval_request,
        }

    def classify_failure(self, state: AgentState) -> dict:
        existing = {item.get("evidence_id") for item in state["classifications"]}
        added = []
        status = state["status"]
        escalation_reason = state["escalation_reason"]
        recovery_attempts = state["recovery_attempts"]
        for observation in state["observations"]:
            if observation.success or observation.error is None or observation.evidence_id in existing:
                continue
            failure = classify_failure(observation.error)
            added.append({
                "evidence_id": observation.evidence_id, "category": failure.category.value,
                "action": failure.action.value, "retryable": failure.retryable,
                "reason": failure.safe_reason,
            })
            if observation.error.code == "APPROVAL_REQUIRED":
                continue
            if failure.action in {RecoveryAction.ESCALATE, RecoveryAction.RECONCILE}:
                status = ExecutionStatus.ESCALATED
                escalation_reason = observation.error.code
            else:
                recovery_attempts += 1
                if recovery_attempts > self.settings.AGENT_MAX_RECOVERY_ATTEMPTS:
                    status = ExecutionStatus.ESCALATED
                    escalation_reason = "RECOVERY_LIMIT_REACHED"
            if status != ExecutionStatus.RUNNING:
                break
        if status == ExecutionStatus.ESCALATED and escalation_reason:
            return {
                "status": status, "escalation_reason": escalation_reason,
                "final_response": f"This request needs human review. Reference {state['execution_id']} ({escalation_reason}).",
                "classifications": [*state["classifications"], *added], "recovery_attempts": recovery_attempts,
            }
        return {"classifications": [*state["classifications"], *added], "status": status,
                "recovery_attempts": recovery_attempts}

    def evaluate_outcome(self, state: AgentState) -> dict:
        try:
            remaining_time(state["deadline"])
            if state["finish"] is not None and state["finish"].outcome == "completed":
                outcomes = VerificationService(
                    self.executor.database, max_retries=self.settings.AGENT_MAX_RETRIES,
                ).verify(requests_for_state(state))
                serialized = [item.model_dump(mode="json") for item in outcomes]
                if any(item.status == VerificationStatus.FAILED for item in outcomes):
                    if outcomes and all(item.reason_code == "MISSING_OPERATION_RECORD" for item in outcomes):
                        return {
                            "status": ExecutionStatus.UNRESOLVED,
                            "verification_results": serialized,
                            "final_response": "The requested outcome could not be verified against committed records.",
                            "errors": [*state["errors"], AgentError(
                                code="OUTCOME_NOT_VERIFIED",
                                message="No committed operation record supports the reported result.",
                            )],
                        }
                    return {
                        "status": ExecutionStatus.ESCALATED,
                        "escalation_reason": "INDEPENDENT_VERIFICATION_FAILED",
                        "verification_results": serialized,
                        "final_response": f"This request needs human review. Reference {state['execution_id']} (INDEPENDENT_VERIFICATION_FAILED).",
                        "errors": [*state["errors"], AgentError(code="INDEPENDENT_VERIFICATION_FAILED", message="Independent checks found a mismatch in the recorded outcome.")],
                    }
                if any(item.status == VerificationStatus.INCONCLUSIVE for item in outcomes):
                    return {
                        "status": ExecutionStatus.ESCALATED,
                        "escalation_reason": "INDEPENDENT_VERIFICATION_INCONCLUSIVE",
                        "verification_results": serialized,
                        "final_response": f"This request needs human review. Reference {state['execution_id']} (INDEPENDENT_VERIFICATION_INCONCLUSIVE).",
                        "errors": [*state["errors"], AgentError(code="INDEPENDENT_VERIFICATION_INCONCLUSIVE", message="The recorded outcome could not be independently verified.")],
                    }
                result = evaluate(state, self.executor.database)
                result["verification_results"] = serialized
                return result
            return evaluate(state, self.executor.database)
        except DeadlineReached:
            return _time_limit(state)
        except Exception:
            return _terminal(state, ExecutionStatus.FAILED, "VERIFICATION_ERROR", "Outcome verification failed.")

    def finalize(self, state: AgentState) -> dict:
        status = state["status"]
        return {
            "final_response": state["final_response"] or TERMINAL_MESSAGES[status],
            "history": [*state["history"], ExecutionEvent(step="terminal", summary=f"Run ended with {status.value}.")],
        }
