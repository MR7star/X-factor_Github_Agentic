import json
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.agent.approvals import ApprovalAccessLost, ApprovalWorkflowError, TrustedApproverContext
from backend.app.agent.service import AgentService
from backend.app.api.dependencies import agent_service
from backend.app.api.schemas.approvals import ApprovalDecisionView, ApprovalQueueView
from backend.app.api.schemas.executions import DecisionRequest
from backend.app.auth.dependencies import current_user, require_roles
from backend.app.db.session import get_db
from backend.app.db.base import utc_now
from backend.app.models import AgentExecution, AppUser, ApprovalRequestRecord

router = APIRouter(prefix="/api/v1/approvals", tags=["Approvals"])


def _row_view(row: ApprovalRequestRecord) -> dict:
    return {"approval_id": row.id, "execution_id": row.execution_id, "customer_id": row.customer_id,
            "operation": row.operation, "payload": json.loads(row.canonical_payload_json),
            "policy_evidence_references": json.loads(row.policy_evidence_refs_json), "status": row.status,
            "created_at": row.created_at, "expires_at": row.expires_at, "decision_at": row.decision_at,
            "approver_id": row.trusted_approver_id, "decision_reason": row.decision_reason}


@router.get("", response_model=list[ApprovalQueueView])
def list_approvals(user: Annotated[AppUser, Depends(require_roles("APPROVER", "ADMIN"))],
                   session: Annotated[Session, Depends(get_db)]) -> list[dict]:
    statement = select(ApprovalRequestRecord).join(
        AgentExecution, AgentExecution.id == ApprovalRequestRecord.execution_id,
    ).where(
        ApprovalRequestRecord.status == "PENDING", ApprovalRequestRecord.expires_at > utc_now(),
        AgentExecution.customer_id == ApprovalRequestRecord.customer_id,
    )
    if user.role != "ADMIN":
        customer_ids = [c.id for c in user.scopes]
        statement = statement.where(ApprovalRequestRecord.customer_id.in_(customer_ids))
    return [_row_view(row) for row in session.scalars(statement.order_by(ApprovalRequestRecord.created_at)).all()]


def _authorized(approval_id: UUID, user: AppUser, session: Session) -> tuple[ApprovalRequestRecord, AgentExecution]:
    row = session.get(ApprovalRequestRecord, approval_id)
    execution = session.get(AgentExecution, row.execution_id) if row else None
    scoped = user.role == "ADMIN" or (execution and execution.customer_id in {c.id for c in user.scopes})
    if row is None or execution is None or row.customer_id != execution.customer_id or not scoped:
        raise HTTPException(404, "Approval request was not found.")
    return row, execution


@router.get("/{approval_id}", response_model=ApprovalQueueView)
def get_approval(approval_id: UUID, user: Annotated[AppUser, Depends(require_roles("APPROVER", "ADMIN"))],
                 session: Annotated[Session, Depends(get_db)]) -> dict:
    return _row_view(_authorized(approval_id, user, session)[0])


def decide(approval_id: UUID, body: DecisionRequest, *, accept: bool, user: AppUser,
           service: AgentService, session: Session) -> dict:
    row, execution = _authorized(approval_id, user, session)
    if execution.initiated_by_user_id == user.id:
        raise HTTPException(403, "An approver cannot decide their own request.")
    # Release the request's authorization read transaction before the approval service writes.
    session.commit()
    caller = TrustedApproverContext(approver_id=str(user.id), app_user_id=user.id)
    try:
        decision = (service.approve(approval_id, caller=caller, reason=body.reason) if accept
                    else service.reject(approval_id, caller=caller, reason=body.reason))
    except ApprovalAccessLost:
        raise HTTPException(404, "Approval request was not found.") from None
    except (ApprovalWorkflowError, ValueError, LookupError):
        raise HTTPException(409, "The approval request cannot be decided in its current state.") from None
    return decision.model_dump(mode="json")


@router.post("/{approval_id}/approve", response_model=ApprovalDecisionView)
def approve(approval_id: UUID, body: DecisionRequest, user: Annotated[AppUser, Depends(require_roles("APPROVER", "ADMIN"))],
            service: Annotated[AgentService, Depends(agent_service)], session: Annotated[Session, Depends(get_db)]) -> dict:
    return decide(approval_id, body, accept=True, user=user, service=service, session=session)


@router.post("/{approval_id}/reject", response_model=ApprovalDecisionView)
def reject(approval_id: UUID, body: DecisionRequest, user: Annotated[AppUser, Depends(require_roles("APPROVER", "ADMIN"))],
           service: Annotated[AgentService, Depends(agent_service)], session: Annotated[Session, Depends(get_db)]) -> dict:
    return decide(approval_id, body, accept=False, user=user, service=service, session=session)
