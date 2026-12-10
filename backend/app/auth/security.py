from datetime import UTC, datetime, timedelta
from uuid import UUID

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from backend.app.core.config import Settings

_hasher = PasswordHasher()
_ALGORITHM = "HS256"


def hash_password(password: str) -> str:
    if len(password) < 12 or len(password) > 1024:
        raise ValueError("Passwords must contain between 12 and 1024 characters.")
    return _hasher.hash(password)


def verify_password(password: str, encoded: str) -> bool:
    try:
        return _hasher.verify(encoded, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def signing_key(settings: Settings) -> str:
    secret = settings.AUTH_SIGNING_KEY
    value = secret.get_secret_value().strip() if secret else ""
    if len(value) < 32:
        raise RuntimeError("AUTH_SIGNING_KEY must be configured with at least 32 characters.")
    return value


def issue_access_token(user_id: UUID, settings: Settings) -> tuple[str, datetime]:
    now = datetime.now(UTC)
    expires = now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    token = jwt.encode({"sub": str(user_id), "iat": now, "exp": expires}, signing_key(settings), algorithm=_ALGORITHM)
    return token, expires


def decode_access_token(token: str, settings: Settings) -> UUID:
    payload = jwt.decode(token, signing_key(settings), algorithms=[_ALGORITHM], options={"require": ["sub", "exp", "iat"]})
    return UUID(payload["sub"])
