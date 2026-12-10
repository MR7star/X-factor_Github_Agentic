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
from backend.app.core.config import Settings, get_settings
from backend.app.models import Order
from backend.app.policy.embeddings import EmbeddingError, OpenAIEmbeddingProvider
from backend.app.policy.evaluation import evaluate_operation
from backend.app.policy.search import PolicySearchInput, policy_search
from backend.app.agent.approvals import ApprovalService, canonical_payload, payload_hash
from backend.app.audit.service import AuditService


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
    def __init__(self, database: Database, *, settings: Settings | None = None, policy_provider=None) -> None:
        self.database = database
        self.settings = settings or get_settings()
        self.policy_provider = policy_provider
        self._resolved_policy_provider = None

    def _embedding_provider(self):
        if self.policy_provider is not None:
            return self.policy_provider
        if self._resolved_policy_provider is not None:
            return self._resolved_policy_provider
        key = self.settings.OPENAI_API_KEY
        if key is None or not key.get_secret_value():
            raise EmbeddingError("A policy embedding provider is not configured.")
        self._resolved_policy_provider = OpenAIEmbeddingProvider(key.get_secret_value(), self.settings.OPENAI_EMBEDDING_MODEL)
        return self._resolved_policy_provider

    def customer_exists(self, customer_id: UUID, deadline: float) -> bool:
        with transaction(self.database, deadline) as session:
            return session.scalar(select(Customer.id).where(Customer.id == customer_id)) is not None

    def execute(
        self, call: PreparedCall, context: TrustedCustomerContext, evidence_id: str,
        failures: set[str], deadline: float, *, observations: list[ToolObservation] | None = None,
    ) -> ToolExecution:
        remaining_time(deadline)
        if call.signature in failures:
            return _failed(call, evidence_id, REPEATED_FAILURE)
        if call.error is not None:
            return _failed(call, evidence_id, call.error)

        name = call.proposal.name
        signature = call.signature
        assert call.request is not None
        try:
            with transaction(self.database, deadline) as session:
                if name == "search_enterprise_policy":
                    request = PolicySearchInput.model_validate(call.request.model_dump())
                    try:
                        result = policy_search(
                            self._embedding_provider(), self.settings.POLICY_INDEX_DIRECTORY,
                            self.settings.POLICY_RETRIEVAL_TOP_K, self.settings.POLICY_RETRIEVAL_MIN_SCORE,
                        )(session, request)
                    except EmbeddingError:
                        result = {"retrieval_status": "unavailable", "message": "Policy retrieval is unavailable.",
                                  "results": []}
                    return ToolExecution(
                        observation=ToolObservation(evidence_id=evidence_id, tool=name, success=True, data=result),
                        signature=signature,
                    )
                tool = TOOL_REGISTRY[name]
                if name in MUTATION_TOOLS:
                    # Take the writer lock before authorizing against the state used by the mutation.
                    table = Payment.__table__ if name == "process_refund" else Inventory.__table__
                    acquire_sqlite_writer(session, table)
                    prior = [item for item in (observations or [])
                             if item.tool == "search_enterprise_policy" and item.success and item.data
                             and item.data.get("retrieval_status") == "matched"]
                    required_id = "DEMO-REFUND-001" if name == "process_refund" else "DEMO-REPLACE-001"
                    if not any(any(row.get("policy_identifier") == required_id
                                   for row in item.data.get("results", [])) for item in prior):
                        return _failed(call, evidence_id, AgentError(
                            code="POLICY_EVIDENCE_REQUIRED",
                            message="Relevant active policy evidence is required before this operation.",
                        ))
                    decision = self._evaluate_request(session, name, context, call.request)
                    if not decision.allowed:
                        return _failed(call, evidence_id, AgentError(code=decision.code, message=decision.explanation))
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
                    if context.execution_id is not None and grant.approval_id is not None:
                        payload = canonical_payload(grant.request)
                        ApprovalService(self.database).mark_consumed(
                            session, grant.approval_id, execution_id=context.execution_id,
                            customer_id=context.customer_id, operation=grant.request.operation,
                            payload=payload,
                            payload_digest=payload_hash(context.execution_id, context.customer_id, payload),
                            operation_id=result.data.operation_id,
                        )
                    if context.execution_id is not None:
                        AuditService.append_in_session(
                            session, execution_id=context.execution_id,
                            event_type="OPERATION_COMMITTED", actor_category="tool",
                            operation_id=result.data.operation_id,
                            correlation_id=None,
                            event_key=f"operation-committed:{result.data.operation_id}",
                            metadata={"operation": grant.request.operation, "status": "committed"},
                        )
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
        except (SQLAlchemyError, SQLiteError) as exc:
            code = "DATABASE_BUSY" if any(token in str(exc).lower() for token in ("database is locked", "database is busy", "locked")) else "DATABASE_ERROR"
            return _failed(call, evidence_id, AgentError(
                code=code, message="The database could not complete the tool call.",
            ), signature=signature)
        except EmbeddingError:
            return _failed(call, evidence_id, AgentError(
                code="POLICY_RETRIEVAL_UNAVAILABLE", message="Policy evidence could not be retrieved.",
            ), signature=signature)
        except (TypeError, ValueError):
            return _failed(call, evidence_id, AgentError(
                code="TOOL_ERROR", message="The application could not complete a tool call.",
            ), signature=signature)

    @staticmethod
    def _evaluate_request(session, name, context, request):
        from backend.app.models import OrderItem
        if name == "process_refund":
            identifier = (Payment.id == request.payment_id if request.payment_id
                          else Payment.payment_reference == request.payment_reference)
            payment = session.scalar(select(Payment).join(Order).where(
                identifier, Order.customer_id == context.customer_id,
            ))
            approval = next((grant for grant in context.refund_approvals
                             if payment and grant.payment_id == payment.id and grant.amount == request.amount), None)
            return evaluate_operation(session, operation=name, customer_id=context.customer_id,
                                      payment_id=payment.id if payment else None, amount=request.amount,
                                      idempotency_key=(f"xfactor-agent-refund-{approval.approval_id.hex}"
                                                       if approval else None))
        identifier = Order.id == request.order_id if request.order_id else Order.order_number == request.order_number
        order = session.scalar(select(Order).where(identifier, Order.customer_id == context.customer_id))
        item = session.scalar(select(OrderItem).where(
            OrderItem.id == request.order_item_id, OrderItem.order_id == order.id,
        )) if order else None
        approval = next((grant for grant in context.replacement_approvals
                         if grant.order_item_id == request.order_item_id and grant.quantity == request.quantity), None)
        return evaluate_operation(session, operation=name, customer_id=context.customer_id,
                                  order_id=order.id if order else None,
                                  order_item_id=item.id if item else request.order_item_id,
                                  quantity=request.quantity,
                                  idempotency_key=(f"xfactor-agent-replacement-{approval.approval_id.hex}"
                                                   if approval else None))
