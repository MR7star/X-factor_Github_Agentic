from dataclasses import dataclass
from hashlib import sha256
from sqlite3 import Error as SQLiteError
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from backend.app.agent.authorization import AccessDenied, ApprovalRequired, MutationGrant, bind_authorized_input
from backend.app.agent.contracts import AgentError, ApprovalRequest, ToolObservation, TrustedCustomerContext
from backend.app.agent.database import DeadlineReached, remaining_time, transaction
from backend.app.agent.provider import ProposedCall
from backend.app.agent.tool_catalog import AGENT_TOOL_SCHEMAS, MUTATION_TOOLS
from backend.app.db.session import Database
from backend.app.models import Customer, Inventory, Payment
from backend.app.schemas.common import OperationData, ToolInput
from backend.app.services.errors import BusinessError
from backend.app.services.transactions import acquire_sqlite_writer
from backend.app.tools import TOOL_REGISTRY


@dataclass(frozen=True)
class PreparedCall:
    proposal: ProposedCall
    signature: str
    request: ToolInput | None
    error: AgentError | None = None


@dataclass(frozen=True)
class MutationReceipt:
    operation_id: UUID
    grant: MutationGrant


@dataclass(frozen=True)
class ToolExecution:
    observation: ToolObservation
    signature: str
    receipt: MutationReceipt | None = None
    approval_request: ApprovalRequest | None = None


def _signature(name: str, arguments: str) -> str:
    return sha256(f"{name}\0{arguments}".encode("utf-8", errors="replace")).hexdigest()


def prepare_call(proposal: ProposedCall) -> PreparedCall:
    schema = AGENT_TOOL_SCHEMAS.get(proposal.name)
    signature = _signature(proposal.name, proposal.arguments)
    if schema is None:
        return PreparedCall(proposal, signature, None, AgentError(
            code="UNKNOWN_TOOL", message="The tool is outside the agent's allowlist.",
        ))
    try:
        if len(proposal.arguments) <= 4096:
            request = schema.model_validate_json(proposal.arguments)
            return PreparedCall(proposal, _signature(proposal.name, request.model_dump_json()), request)
    except ValidationError:
        pass
    return PreparedCall(proposal, signature, None, AgentError(
        code="INVALID_ARGUMENTS", message="The proposed arguments failed validation.",
    ))


def _failed(
    call: PreparedCall, evidence_id: str, error: AgentError, *, signature: str | None = None,
    approval_request: ApprovalRequest | None = None,
) -> ToolExecution:
    return ToolExecution(
        observation=ToolObservation(
            evidence_id=evidence_id,
            tool=call.proposal.name if call.proposal.name in AGENT_TOOL_SCHEMAS else "unknown_tool",
            success=False, error=error,
        ),
        signature=signature or call.signature,
        approval_request=approval_request,
    )


REPEATED_FAILURE = AgentError(
    code="REPEATED_UNSUCCESSFUL_ACTION", message="An identical unsuccessful action was blocked.",
)


class ToolExecutor:
    def __init__(self, database: Database) -> None:
        self.database = database

    def customer_exists(self, customer_id: UUID, deadline: float) -> bool:
        with transaction(self.database, deadline) as session:
            return session.scalar(select(Customer.id).where(Customer.id == customer_id)) is not None

    def execute(
        self, call: PreparedCall, context: TrustedCustomerContext, evidence_id: str,
        failures: set[str], deadline: float,
    ) -> ToolExecution:
        remaining_time(deadline)
        if call.signature in failures:
            return _failed(call, evidence_id, REPEATED_FAILURE)
        if call.error is not None:
            return _failed(call, evidence_id, call.error)

        name = call.proposal.name
        tool = TOOL_REGISTRY[name]
        signature = call.signature
        assert call.request is not None
        try:
            with transaction(self.database, deadline) as session:
                if name in MUTATION_TOOLS:
                    # Take the writer lock before authorizing against the state used by the mutation.
                    table = Payment.__table__ if name == "process_refund" else Inventory.__table__
                    acquire_sqlite_writer(session, table)
                arguments, grant = bind_authorized_input(session, context, call.request)
                request = tool.input_schema.model_validate(arguments)
                signature = _signature(name, request.model_dump_json())
                if signature in failures:
                    return _failed(call, evidence_id, REPEATED_FAILURE, signature=signature)
                result = tool.execute_in_transaction(request, session=session)
                data = result.data.model_dump(mode="json")
                receipt = None
                if grant is not None:
                    if not isinstance(result.data, OperationData):
                        raise TypeError("The mutation did not return an operation identifier.")
                    receipt = MutationReceipt(result.data.operation_id, grant)
                if name == "check_inventory":
                    data = {"total_available": data["total_available"]}
            return ToolExecution(
                observation=ToolObservation(evidence_id=evidence_id, tool=name, success=True, data=data),
                signature=signature, receipt=receipt,
            )
        except ApprovalRequired as exc:
            return _failed(call, evidence_id, AgentError(
                code="APPROVAL_REQUIRED", message="This exact operation needs trusted approval.",
            ), approval_request=exc.request)
        except AccessDenied:
            return _failed(call, evidence_id, AgentError(
                code="ACCESS_DENIED", message="The resource is unavailable to this customer.",
            ))
        except BusinessError as exc:
            return _failed(call, evidence_id, AgentError(code=exc.code, message=str(exc)), signature=signature)
        except (SQLAlchemyError, SQLiteError):
            return _failed(call, evidence_id, AgentError(
                code="DATABASE_ERROR", message="The database could not complete the tool call.",
            ), signature=signature)
        except (TypeError, ValueError):
            return _failed(call, evidence_id, AgentError(
                code="TOOL_ERROR", message="The application could not complete the tool call.",
            ), signature=signature)
