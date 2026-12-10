import asyncio
import re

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


REQUEST_CONTRACT = TypeAdapter(CustomerRequest)
TIME_LIMIT_ERROR = AgentError(code="TIME_LIMIT", message="The execution deadline elapsed.")
CALL_ID = re.compile(r"[A-Za-z0-9_-]{1,128}")
FUNCTION_NAME = re.compile(r"[A-Za-z0-9_-]{1,64}")

PROVIDER_MESSAGES = {
    "OPENAI_NOT_CONFIGURED": "An OpenAI API key is required for the configured provider.",
    "PROVIDER_ERROR": "The model provider could not complete the request.",
    "PROVIDER_TIMEOUT": "The model provider timed out.",
    "INVALID_PROVIDER_RESPONSE": "The model provider returned an invalid decision.",
}


def _terminal(state: AgentState, status: ExecutionStatus, code: str, message: str) -> dict:
    return {"status": status, "errors": [*state["errors"], AgentError(code=code, message=message)]}


def _time_limit(state: AgentState) -> dict:
    return {"status": ExecutionStatus.LIMIT_REACHED, "errors": [*state["errors"], TIME_LIMIT_ERROR]}


class AgentNodes:
    def __init__(self, settings: Settings, provider: ModelProvider, executor: ToolExecutor) -> None:
        self.settings = settings
        self.provider = provider
        self.executor = executor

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
        try:
            async with asyncio.timeout(timeout):
                turn = await self.provider.decide(messages=state["messages"], tools=TOOL_SPECS, timeout=timeout)
            remaining_time(state["deadline"])
            if not isinstance(turn, ProviderTurn) or bool(turn.calls) == (turn.finish is not None):
                raise ProviderError("INVALID_PROVIDER_RESPONSE")
            finish = FinishProposal.model_validate(turn.finish) if turn.finish is not None else None
        except (TimeoutError, DeadlineReached):
            return {**_time_limit(state), "iterations": iterations}
        except ProviderError as exc:
            code = exc.code if exc.code in PROVIDER_MESSAGES else "PROVIDER_ERROR"
            return {**_terminal(state, ExecutionStatus.FAILED, code, PROVIDER_MESSAGES[code]), "iterations": iterations}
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
        return {"prepared_calls": tuple(map(prepare_call, calls))}

    def execute_tools(self, state: AgentState) -> dict:
        observations = state["observations"].copy()
        receipts = state["receipts"].copy()
        history = state["history"].copy()
        errors = state["errors"].copy()
        failures = state["failures"].copy()
        tool_calls = state["tool_calls"]
        objective = state["objective"]
        status = ExecutionStatus.RUNNING
        approval_request = None
        assistant_calls = []
        feedback = []
        for call in state["prepared_calls"]:
            tool_calls += 1
            name = call.proposal.name
            if name in MUTATION_TOOLS:
                objective = Objective.REFUND if name == "process_refund" else Objective.REPLACEMENT
            elif objective == Objective.UNDERSTAND_REQUEST:
                objective = Objective.INFORMATION
            try:
                result = self.executor.execute(call, state["context"], f"e{tool_calls}", failures,
                                               state["deadline"], observations=observations)
            except DeadlineReached:
                status = ExecutionStatus.LIMIT_REACHED
                errors.append(TIME_LIMIT_ERROR)
                break
            except Exception:
                status = ExecutionStatus.FAILED
                errors.append(AgentError(code="TOOL_ERROR", message="The application could not complete a tool call."))
                break

            observation = result.observation
            observations.append(observation)
            if result.receipt is not None:
                receipts[observation.evidence_id] = result.receipt
            if observation.error is not None:
                errors.append(observation.error)
                failures.update((call.signature, result.signature))
            outcome = "returned a result" if observation.success else f"returned {observation.error.code}"
            history.append(ExecutionEvent(step="tool", summary=f"{observation.tool} {outcome}."))
            assistant_calls.append({
                "id": call.proposal.call_id, "type": "function",
                "function": {
                    "name": name,
                    "arguments": call.proposal.arguments if len(call.proposal.arguments) <= 4096 else "{}",
                },
            })
            feedback.append({
                "role": "tool", "tool_call_id": call.proposal.call_id, "content": observation.model_dump_json(),
            })
            if result.approval_request is not None:
                approval_request = result.approval_request
                status = ExecutionStatus.REQUIRES_APPROVAL
                break
            if observation.error is not None and observation.error.code == REPEATED_FAILURE.code:
                status = ExecutionStatus.UNRESOLVED
                break

        messages = state["messages"]
        if assistant_calls:
            messages = [*messages, {"role": "assistant", "tool_calls": assistant_calls}, *feedback]
        return {
            "messages": messages, "observations": observations, "receipts": receipts, "history": history,
            "failures": failures, "tool_calls": tool_calls, "errors": errors, "objective": objective,
            "status": status, "approval_request": approval_request,
        }

    def evaluate_outcome(self, state: AgentState) -> dict:
        try:
            remaining_time(state["deadline"])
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
