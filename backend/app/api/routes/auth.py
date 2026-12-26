from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from backend.app.api.schemas.auth import LoginRequest, SignupRequest, TokenResponse, UserResponse
from backend.app.auth.dependencies import current_user
from backend.app.auth.security import hash_password, issue_access_token, signing_key, verify_password
from backend.app.auth.rate_limit import login_rate_limiter
from backend.app.db.session import get_db
from backend.app.models import AppUser, Customer
from backend.app.services.transactions import acquire_sqlite_writer

router = APIRouter(prefix="/api/v1/auth", tags=["Authentication"])


@router.post("/signup", response_model=UserResponse, status_code=201)
def signup(body: SignupRequest, request: Request, session: Annotated[Session, Depends(get_db)]) -> UserResponse:
    settings = request.app.state.settings
    mode = settings.CUSTOMER_SIGNUP_MODE
    if mode == "DISABLED" or (mode == "DEMO_ONLY" and settings.EXECUTION_MODE != "DEMO"):
        raise HTTPException(403, "Self-service registration is unavailable. Contact your administrator.")
    try:
        signing_key(settings)
    except RuntimeError:
        raise HTTPException(503, "Authentication is not configured.") from None
    client_host = request.client.host if request.client else "unknown"
    limiter = request.app.state.signup_rate_limiter
    retry_after = limiter.reserve_attempt(client_host)
    if retry_after is not None:
        raise HTTPException(429, "Too many registration attempts. Try again later.", headers={"Retry-After": str(retry_after)})

    conflict = "An account or customer record with this email already exists. Sign in or contact your administrator."
    password_hash = hash_password(body.password)
    try:
        with session.begin():
            acquire_sqlite_writer(session, Customer.__table__)
            # Existing enterprise records may only be linked by trusted provisioning.
            if (session.scalar(select(AppUser.id).where(func.lower(AppUser.email) == body.email))
                    or session.scalar(select(Customer.id).where(func.lower(Customer.email) == body.email))):
                raise HTTPException(409, conflict)
            customer = Customer(name=body.name, email=body.email)
            session.add(customer)
            session.flush()
            user = AppUser(email=body.email, password_hash=password_hash, role="CUSTOMER", customer_id=customer.id)
            session.add(user)
            session.flush()
            result = UserResponse(id=user.id, email=user.email, role=user.role, customer_id=user.customer_id)
    except IntegrityError:
        raise HTTPException(409, conflict) from None
    except SQLAlchemyError:
        raise HTTPException(503, "Registration is temporarily unavailable.") from None
    return result


@router.post("/login", response_model=TokenResponse)
def login(body: LoginRequest, request: Request, session: Annotated[Session, Depends(get_db)]) -> TokenResponse:
    client_host = request.client.host if request.client else "unknown"
    key = login_rate_limiter.key(client_host, body.email)
    retry_after = login_rate_limiter.retry_after(key)
    if retry_after is not None:
        raise HTTPException(429, "Too many login attempts. Try again later.", headers={"Retry-After": str(retry_after)})
    user = session.scalar(select(AppUser).where(AppUser.email == body.email, AppUser.is_active.is_(True)))
    if user is None or not verify_password(body.password, user.password_hash):
        login_rate_limiter.failure(key)
        raise HTTPException(status_code=401, detail="Invalid email or password.", headers={"WWW-Authenticate": "Bearer"})
    try:
        token, expires = issue_access_token(user.id, request.app.state.settings, token_version=user.token_version)
    except RuntimeError:
        raise HTTPException(status_code=503, detail="Authentication is not configured.") from None
    login_rate_limiter.success(key)
    return TokenResponse(access_token=token, expires_at=expires)


@router.get("/me", response_model=UserResponse)
def me(user: Annotated[AppUser, Depends(current_user)]) -> UserResponse:
    return UserResponse(id=user.id, email=user.email, role=user.role, customer_id=user.customer_id)


@router.post("/logout", status_code=204)
def logout(user: Annotated[AppUser, Depends(current_user)], session: Annotated[Session, Depends(get_db)]) -> Response:
    session.execute(update(AppUser).where(AppUser.id == user.id).values(token_version=AppUser.token_version + 1))
    session.commit()
    return Response(status_code=204)
