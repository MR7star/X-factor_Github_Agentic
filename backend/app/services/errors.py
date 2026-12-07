from backend.app.schemas.common import ErrorCode


class BusinessError(Exception):
    """Expected rejection carrying a message safe to show the caller."""

    def __init__(self, code: ErrorCode, message: str) -> None:
        super().__init__(message)
        self.code = code


def idempotency_conflict() -> BusinessError:
    return BusinessError(
        ErrorCode.IDEMPOTENCY_CONFLICT,
        "This idempotency key was already used for a different request.",
    )
