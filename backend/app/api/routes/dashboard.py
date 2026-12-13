from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.app.api.schemas.runtime import (
    DashboardAnalyticsResponse,
    DashboardSummaryResponse,
    ExecutionActivityBucket,
    ExecutionStatusCount,
    PersistedExecutionStatus,
    RecentExecutionActivity,
    VerificationOutcome,
    VerificationOutcomeCount,
)
from backend.app.auth.dependencies import current_user
from backend.app.db.session import get_db
from backend.app.models import AgentExecution, AppUser, Order, Payment, Refund, VerificationRecord

router = APIRouter(prefix="/api/v1/dashboard", tags=["Dashboard"])


EXECUTION_STATUSES = tuple(PersistedExecutionStatus)
VERIFICATION_OUTCOMES = tuple(VerificationOutcome)


def _authorized_customer_ids(user: AppUser) -> list | None:
    """Return None only for admins; empty lists intentionally fail closed."""
    if user.role == "ADMIN":
        return None
    if user.role == "CUSTOMER":
        return [user.customer_id] if user.customer_id else []
    if user.role == "APPROVER":
        return [customer.id for customer in user.scopes]
    return []


def _scope(query, customer_ids: list | None, column):
    return query if customer_ids is None else query.where(column.in_(customer_ids))


@router.get("/summary", response_model=DashboardSummaryResponse)
def summary(user: Annotated[AppUser, Depends(current_user)],
            session: Annotated[Session, Depends(get_db)]) -> DashboardSummaryResponse:
    customer_ids = _authorized_customer_ids(user)
    execution_query = _scope(select(func.count(AgentExecution.id)), customer_ids, AgentExecution.customer_id)
    order_query = _scope(select(func.count(Order.id)), customer_ids, Order.customer_id)
    payment_query = select(func.count(Payment.id)).join(Order)
    refund_query = select(func.count(Refund.id)).join(Payment).join(Order)
    if customer_ids is not None:
        payment_query = payment_query.where(Order.customer_id.in_(customer_ids))
        refund_query = refund_query.where(Order.customer_id.in_(customer_ids))
    pending_query = _scope(
        select(func.count(AgentExecution.id)).where(AgentExecution.status == "PAUSED_FOR_APPROVAL"),
        customer_ids,
        AgentExecution.customer_id,
    )
    return DashboardSummaryResponse(
        executions=session.scalar(execution_query) or 0,
        pending_approvals=session.scalar(pending_query) or 0,
        orders=session.scalar(order_query) or 0,
        payments=session.scalar(payment_query) or 0,
        refunds=session.scalar(refund_query) or 0,
    )


@router.get(
    "/analytics",
    response_model=DashboardAnalyticsResponse,
    summary="Read role-scoped dashboard analytics",
    description=(
        "Aggregates execution records created during the last 7, 30, or 90 UTC calendar dates. "
        "The interval is half-open [start_at, end_at), with end_at set to the current UTC time. "
        "Activity counts records by creation date and status counts their current persisted status. "
        "Verification counts are verification attempts, not unique executions."
    ),
)
def analytics(
    user: Annotated[AppUser, Depends(current_user)],
    session: Annotated[Session, Depends(get_db)],
    range_days: Annotated[int, Query(ge=7, le=90, description="UTC calendar window: 7, 30, or 90 days")] = 30,
) -> DashboardAnalyticsResponse:
    if range_days not in {7, 30, 90}:
        raise HTTPException(status_code=422, detail="range_days must be 7, 30, or 90.")
    now = datetime.now(UTC)
    today = now.date()
    first_day = today - timedelta(days=range_days - 1)
    start_at = datetime.combine(first_day, time.min, tzinfo=UTC)
    customer_ids = _authorized_customer_ids(user)

    # SQLite stores UTCDateTime values as normalized ISO timestamps; date() therefore
    # groups their UTC calendar day without relying on the host's local timezone.
    created_day = func.date(AgentExecution.created_at)
    grouped = _scope(
        select(AgentExecution.status, created_day, func.count(AgentExecution.id))
        .where(AgentExecution.created_at >= start_at, AgentExecution.created_at < now)
        .group_by(AgentExecution.status, created_day),
        customer_ids,
        AgentExecution.customer_id,
    )
    status_counts = {status: 0 for status in EXECUTION_STATUSES}
    daily_counts = {first_day + timedelta(days=offset): 0 for offset in range(range_days)}
    for status, raw_day, count in session.execute(grouped):
        if status in status_counts:
            status_counts[status] += count
        bucket_day = raw_day if isinstance(raw_day, date) else date.fromisoformat(raw_day)
        if bucket_day in daily_counts:
            daily_counts[bucket_day] += count

    recent_query = _scope(
        select(AgentExecution)
        .where(AgentExecution.created_at >= start_at, AgentExecution.created_at < now)
        .order_by(AgentExecution.created_at.desc(), AgentExecution.id.desc())
        .limit(10),
        customer_ids,
        AgentExecution.customer_id,
    )
    recent = session.scalars(recent_query).all()

    verification_query = (
        select(VerificationRecord.status, func.count(VerificationRecord.id))
        .join(AgentExecution, AgentExecution.id == VerificationRecord.execution_id)
        .where(VerificationRecord.verified_at >= start_at, VerificationRecord.verified_at < now)
        .group_by(VerificationRecord.status)
    )
    verification_query = _scope(verification_query, customer_ids, AgentExecution.customer_id)
    verification_counts = {outcome: 0 for outcome in VERIFICATION_OUTCOMES}
    for outcome, count in session.execute(verification_query):
        if outcome in verification_counts:
            verification_counts[outcome] = count

    return DashboardAnalyticsResponse(
        range_days=range_days,
        start_at=start_at,
        end_at=now,
        total_executions=sum(status_counts.values()),
        status_distribution=[ExecutionStatusCount(status=status, count=status_counts[status]) for status in EXECUTION_STATUSES],
        activity=[ExecutionActivityBucket(date=day, created_count=count) for day, count in daily_counts.items()],
        recent_executions=[
            RecentExecutionActivity(
                execution_id=row.id,
                status=row.status,
                created_at=row.created_at,
                updated_at=row.updated_at,
            )
            for row in recent
        ],
        verification_attempts=sum(verification_counts.values()),
        verification_outcomes=[
            VerificationOutcomeCount(status=outcome, count=verification_counts[outcome])
            for outcome in VERIFICATION_OUTCOMES
        ],
    )
