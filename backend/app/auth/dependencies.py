from collections.abc import Callable
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.auth.security import decode_access_token
from backend.app.db.session import get_db
from backend.app.models import AppUser

bearer = HTTPBearer(auto_error=False)


def current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    session: Annotated[Session, Depends(get_db)],
) -> AppUser:
    unauthorized = HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.",
                                 headers={"WWW-Authenticate": "Bearer"})
    if credentials is None:
        raise unauthorized
    try:
        user_id, token_version = decode_access_token(credentials.credentials, session.info["settings"])
    except (jwt.PyJWTError, ValueError, RuntimeError, KeyError):
        raise unauthorized from None
    user = session.scalar(select(AppUser).where(AppUser.id == user_id, AppUser.is_active.is_(True)))
    if user is None or user.token_version != token_version:
        raise unauthorized
    # Release the authentication read transaction before handlers start separate write transactions.
    session.commit()
    return user


def require_roles(*roles: str) -> Callable:
    def dependency(user: Annotated[AppUser, Depends(current_user)]) -> AppUser:
        if user.role not in roles:
            raise HTTPException(status_code=403, detail="This account is not authorized for this operation.")
        return user
    return dependency


def customer_scope(user: AppUser) -> set:
    if user.role == "ADMIN":
        return set()  # Empty means unrestricted; use can_access_customer for checks.
    if user.role == "CUSTOMER":
        return {user.customer_id} if user.customer_id else set()
    return {customer.id for customer in user.scopes}


def can_access_customer(user: AppUser, customer_id) -> bool:
    return user.role == "ADMIN" or customer_id in customer_scope(user)


def auth_session(session: Session, request) -> Session:
    session.info["settings"] = request.app.state.settings
    return session
