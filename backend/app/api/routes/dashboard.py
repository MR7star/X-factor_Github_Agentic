from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.app.api.schemas.runtime import DashboardSummaryResponse
from backend.app.auth.dependencies import current_user
from backend.app.db.session import get_db
from backend.app.models import AgentExecution, AppUser, Order, Payment, Refund

router = APIRouter(prefix="/api/v1/dashboard", tags=["Dashboard"])


@router.get("/summary", response_model=DashboardSummaryResponse)
def summary(user: Annotated[AppUser, Depends(current_user)],
            session: Annotated[Session, Depends(get_db)]) -> DashboardSummaryResponse:
    customer_ids = None
    if user.role == "CUSTOMER":
        customer_ids = [user.customer_id] if user.customer_id else []
    elif user.role == "APPROVER":
        customer_ids = [c.id for c in user.scopes]
    execution_query = select(func.count(AgentExecution.id))
    order_query = select(func.count(Order.id))
    payment_query = select(func.count(Payment.id))
    refund_query = select(func.count(Refund.id))
    if customer_ids is not None:
        execution_query = execution_query.where(AgentExecution.customer_id.in_(customer_ids))
        order_query = order_query.where(Order.customer_id.in_(customer_ids))
        payment_query = payment_query.join(Order).where(Order.customer_id.in_(customer_ids))
        refund_query = refund_query.join(Payment).join(Order).where(Order.customer_id.in_(customer_ids))
    pending_query = select(func.count(AgentExecution.id)).where(AgentExecution.status == "PAUSED_FOR_APPROVAL")
    if customer_ids is not None:
        pending_query = pending_query.where(AgentExecution.customer_id.in_(customer_ids))
    return DashboardSummaryResponse(
        executions=session.scalar(execution_query) or 0,
        pending_approvals=session.scalar(pending_query) or 0,
        orders=session.scalar(order_query) or 0,
        payments=session.scalar(payment_query) or 0,
        refunds=session.scalar(refund_query) or 0,
    )
