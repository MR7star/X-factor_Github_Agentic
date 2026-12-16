from typing import Annotated
from uuid import UUID
import logging
import json

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response
from sqlalchemy.exc import IntegrityError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.app.agent.contracts import TrustedCustomerContext
from backend.app.agent.approvals import ApprovalWorkflowError
from backend.app.agent.service import AgentService
from backend.app.api.dependencies import agent_service
from backend.app.api.schemas.approvals import ExecutionApprovalView
from backend.app.api.schemas.executions import ExecutionCreate, ExecutionPage, ExecutionView
from backend.app.auth.dependencies import can_access_customer, current_user, require_roles
from backend.app.db.session import get_db
from backend.app.models import AgentExecution, AppUser, ApprovalRequestRecord

router = APIRouter(prefix="/api/v1/executions", tags=["Executions"])
logger = logging.getLogger(__name__)


def _view(row: AgentExecution) -> ExecutionView:
    try:
        final_response = json.loads(row.checkpoint_json).get("final_response")
    except (TypeError, json.JSONDecodeError):
        final_response = None
    return ExecutionView(execution_id=row.id, customer_id=row.customer_id, status=row.status,
                         request=row.original_request, current_step=row.current_step,
                         iterations=row.iterations, tool_calls=row.tool_calls, created_at=row.created_at,
                         updated_at=row.updated_at, approval_id=row.pending_approval_id,
                         final_response=final_response)


@router.post("", response_model=ExecutionView, status_code=201)
async def submit(body: ExecutionCreate, user: Annotated[AppUser, Depends(require_roles("CUSTOMER"))],
                 service: Annotated[AgentService, Depends(agent_service)],
                 session: Annotated[Session, Depends(get_db)], response: Response,
                 submission_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None) -> ExecutionView:
    if user.customer_id is None:
        raise HTTPException(403, "The customer account is not linked to an enterprise customer.")
    if submission_key is not None and (not 8 <= len(submission_key) <= 128
                                       or not all(ch.isalnum() or ch in "._:-" for ch in submission_key)):
        raise HTTPException(422, "Idempotency-Key must contain 8 to 128 safe characters.")
    if submission_key:
        existing = session.scalar(select(AgentExecution).where(
            AgentExecution.customer_id == user.customer_id,
            AgentExecution.submission_key == submission_key,
        ))
        if existing is not None:
            if existing.original_request != body.request:
                raise HTTPException(409, "This idempotency key was already used for a different request.")
            response.status_code = 200
            response.headers["Idempotency-Replayed"] = "true"
            return _view(existing)
        # The lookup starts a SQLite read transaction; close it before AgentService writes.
        session.commit()
    try:
        result = await service.run(body.request, trusted_context=TrustedCustomerContext(customer_id=user.customer_id),
                                   initiated_by_user_id=user.id, submission_key=submission_key)
    except IntegrityError:
        if submission_key:
            existing = session.scalar(select(AgentExecution).where(
                AgentExecution.customer_id == user.customer_id, AgentExecution.submission_key == submission_key,
            ))
            if existing is not None and existing.original_request == body.request:
                response.status_code = 200
                response.headers["Idempotency-Replayed"] = "true"
                return _view(existing)
            if existing is not None:
                raise HTTPException(409, "This idempotency key was already used for a different request.") from None
        raise HTTPException(503, "The resolution service could not complete this request.") from None
    except Exception as exc:
        logger.error("Execution request failed (%s).", type(exc).__name__)
        raise HTTPException(503, "The resolution service could not complete this request.") from None
    row = session.get(AgentExecution, result.execution_id)
    if row is None:
        raise HTTPException(503, "The execution could not be persisted.")
    view = _view(row)
    return view.model_copy(update={"approval_id": result.approval_id, "final_response": result.final_response})


@router.get("", response_model=ExecutionPage)
def list_executions(user: Annotated[AppUser, Depends(current_user)], session: Annotated[Session, Depends(get_db)],
                    limit: Annotated[int, Query(ge=1, le=100)] = 25,
                    offset: Annotated[int, Query(ge=0)] = 0) -> ExecutionPage:
    if user.role == "CUSTOMER":
        scope = [user.customer_id] if user.customer_id else []
    elif user.role == "APPROVER":
        scope = [c.id for c in user.scopes]
    else:
        scope = None
    statement = select(AgentExecution)
    count = select(func.count(AgentExecution.id))
    if scope is not None:
        statement = statement.where(AgentExecution.customer_id.in_(scope))
        count = count.where(AgentExecution.customer_id.in_(scope))
    rows = session.scalars(statement.order_by(AgentExecution.created_at.desc()).limit(limit).offset(offset)).all()
    return ExecutionPage(items=[_view(row) for row in rows], limit=limit, offset=offset,
                         total=session.scalar(count) or 0)


@router.get("/{execution_id}", response_model=ExecutionView)
def get_execution(execution_id: UUID, user: Annotated[AppUser, Depends(current_user)],
                  session: Annotated[Session, Depends(get_db)]) -> ExecutionView:
    row = session.get(AgentExecution, execution_id)
    if row is None or not can_access_customer(user, row.customer_id):
        raise HTTPException(404, "Execution was not found.")
    return _view(row)


@router.get("/{execution_id}/approval", response_model=ExecutionApprovalView)
def get_execution_approval(execution_id: UUID, user: Annotated[AppUser, Depends(require_roles("CUSTOMER"))],
                           session: Annotated[Session, Depends(get_db)]) -> dict:
    if user.customer_id is None:
        raise HTTPException(403, "The customer account is not linked to an enterprise customer.")
    row = session.get(AgentExecution, execution_id)
    if row is None or row.customer_id != user.customer_id:
        raise HTTPException(404, "Execution was not found.")
    if row.pending_approval_id is None:
        return {"approval_id": None, "status": None, "expires_at": None}
    approval = session.scalar(select(ApprovalRequestRecord).where(
        ApprovalRequestRecord.id == row.pending_approval_id,
        ApprovalRequestRecord.customer_id == user.customer_id,
    ))
    if approval is None:
        raise HTTPException(404, "Approval request was not found.")
    return {"approval_id": approval.id, "status": approval.status, "expires_at": approval.expires_at}


@router.post("/{execution_id}/resume", response_model=ExecutionView)
async def resume(execution_id: UUID, user: Annotated[AppUser, Depends(require_roles("CUSTOMER"))],
                 service: Annotated[AgentService, Depends(agent_service)],
                 session: Annotated[Session, Depends(get_db)]) -> ExecutionView:
    if user.customer_id is None:
        raise HTTPException(403, "The customer account is not linked to an enterprise customer.")
    row = session.get(AgentExecution, execution_id)
    if row is None or row.customer_id != user.customer_id:
        raise HTTPException(404, "Execution was not found.")
    if row.pending_approval_id is None:
        raise HTTPException(409, "This execution has no approved action to resume.")
    session.commit()
    try:
        result = await service.resume_approved(row.pending_approval_id,
            trusted_context=TrustedCustomerContext(customer_id=user.customer_id))
    except (ApprovalWorkflowError, ValueError, LookupError):
        raise HTTPException(409, "The execution cannot be resumed in its current state.") from None
    except Exception:
        raise HTTPException(503, "The resolution service could not resume this request.") from None
    session.expire_all()
    row = session.get(AgentExecution, result.execution_id)
    return _view(row).model_copy(update={"approval_id": result.approval_id, "final_response": result.final_response})


@router.post("/{execution_id}/cancel", status_code=204)
def cancel(execution_id: UUID, user: Annotated[AppUser, Depends(require_roles("CUSTOMER"))],
           service: Annotated[AgentService, Depends(agent_service)]) -> None:
    if user.customer_id is None or not service.cancel(execution_id,
            trusted_context=TrustedCustomerContext(customer_id=user.customer_id)):
        raise HTTPException(404, "Execution was not found or cannot be cancelled.")
