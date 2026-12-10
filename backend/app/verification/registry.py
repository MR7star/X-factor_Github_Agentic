from collections.abc import Callable

from sqlalchemy.orm import Session

from backend.app.verification.contracts import VerificationOutcome, VerificationRequest, VerificationType

Verifier = Callable[[Session, VerificationRequest], VerificationOutcome]


class VerificationRegistry:
    def __init__(self) -> None:
        self._verifiers: dict[VerificationType, Verifier] = {}

    def register(self, verification_type: VerificationType, verifier: Verifier) -> None:
        if verification_type in self._verifiers:
            raise ValueError(f"Verifier for {verification_type.value} is already registered.")
        self._verifiers[verification_type] = verifier

    def verify(self, session: Session, request: VerificationRequest) -> VerificationOutcome:
        verifier = self._verifiers.get(request.verification_type)
        if verifier is None:
            return VerificationOutcome(
                verification_type=request.verification_type, status="NOT_APPLICABLE",
                operation_id=request.operation_id, reason_code="VERIFIER_NOT_REGISTERED",
            )
        return verifier(session, request)
