from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from backend.app.audit.contracts import TrustedAuditCaller
from backend.app.audit.service import AuditQueryService
from backend.app.api.schemas.evidence import (
    ExecutionAuditPublic, VerificationHistoryPublic, project_audit, project_verification,
)
from backend.app.auth.dependencies import can_access_customer, current_user
from backend.app.db.session import get_db
from backend.app.models import AgentExecution, AppUser

router = APIRouter(prefix="/api/v1", tags=["Audit and verification"])


@router.get("/audit/executions/{execution_id}", response_model=ExecutionAuditPublic,
            response_model_exclude_none=True)
def audit_history(execution_id: UUID, user: Annotated[AppUser, Depends(current_user)],
                  session: Annotated[Session, Depends(get_db)], request: Request) -> ExecutionAuditPublic:
    execution = session.get(AgentExecution, execution_id)
    if execution is None or not can_access_customer(user, execution.customer_id):
        raise HTTPException(404, "Execution was not found.")
    result = AuditQueryService(request.app.state.database).get_execution_history(
        execution_id, caller=TrustedAuditCaller(customer_id=execution.customer_id))
    if result is None:
        raise HTTPException(404, "Execution was not found.")
    return project_audit(result)


@router.get("/verification/executions/{execution_id}", response_model=VerificationHistoryPublic,
            response_model_exclude_none=True)
def verification_history(execution_id: UUID, user: Annotated[AppUser, Depends(current_user)],
                         session: Annotated[Session, Depends(get_db)], request: Request) -> VerificationHistoryPublic:
    execution = session.get(AgentExecution, execution_id)
    if execution is None or not can_access_customer(user, execution.customer_id):
        raise HTTPException(404, "Execution was not found.")
    result = AuditQueryService(request.app.state.database).get_execution_history(
        execution_id, caller=TrustedAuditCaller(customer_id=execution.customer_id))
    if result is None:
        raise HTTPException(404, "Execution was not found.")
    return VerificationHistoryPublic(
        execution_id=execution_id, results=[project_verification(v) for v in result.verification_results],
    )
