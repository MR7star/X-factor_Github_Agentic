from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.api.schemas.auth import LoginRequest, TokenResponse, UserResponse
from backend.app.auth.dependencies import current_user
from backend.app.auth.security import issue_access_token, verify_password
from backend.app.db.session import get_db
from backend.app.models import AppUser

router = APIRouter(prefix="/api/v1/auth", tags=["Authentication"])


@router.post("/login", response_model=TokenResponse)
def login(body: LoginRequest, request: Request, session: Annotated[Session, Depends(get_db)]) -> TokenResponse:
    user = session.scalar(select(AppUser).where(AppUser.email == body.email, AppUser.is_active.is_(True)))
    if user is None or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password.", headers={"WWW-Authenticate": "Bearer"})
    try:
        token, expires = issue_access_token(user.id, request.app.state.settings)
    except RuntimeError:
        raise HTTPException(status_code=503, detail="Authentication is not configured.") from None
    return TokenResponse(access_token=token, expires_at=expires)


@router.get("/me", response_model=UserResponse)
def me(user: Annotated[AppUser, Depends(current_user)]) -> UserResponse:
    return UserResponse(id=user.id, email=user.email, role=user.role, customer_id=user.customer_id)
