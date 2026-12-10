"""Independent, fresh-session verification for selected agent evidence."""

import json

from sqlalchemy.exc import SQLAlchemyError

from backend.app.audit.service import AuditService
from backend.app.db.session import Database
from backend.app.models import AgentExecution, VerificationRecord
from backend.app.verification.common import outcome as make_outcome
from backend.app.verification.reconciliation import requests_for_state
from backend.app.verification.contracts import (
    VerificationOutcome, VerificationRequest, VerificationStatus, VerificationType,
)
from backend.app.verification.read_only import verify_read_only
from backend.app.verification.refunds import verify_refund
from backend.app.verification.registry import VerificationRegistry
from backend.app.verification.replacements import verify_replacement


def default_registry() -> VerificationRegistry:
    registry = VerificationRegistry()
    registry.register(VerificationType.REFUND, verify_refund)
    registry.register(VerificationType.REPLACEMENT, verify_replacement)
    registry.register(VerificationType.READ_ONLY, verify_read_only)
    return registry


class VerificationService:
    def __init__(self, database: Database, *, registry: VerificationRegistry | None = None, max_retries: int = 0):
        self.database = database
        self.registry = registry or default_registry()
        self.max_retries = max(0, max_retries)

    def verify(self, requests: list[VerificationRequest]) -> list[VerificationOutcome]:
        results = []
        for request in requests:
            outcome = None
            for attempt in range(1, self.max_retries + 2):
                try:
                    with self.database.session() as session, session.begin():
                        # This session is intentionally independent from tool execution and outcome rendering.
                        session.get(AgentExecution, request.execution_id)
                        outcome = self.registry.verify(session, request)
                        outcome.attempt_number = attempt
                        row = VerificationRecord(
                            execution_id=request.execution_id, customer_id=request.customer_id,
                            operation_id=request.operation_id, verification_type=outcome.verification_type.value,
                            status=outcome.status.value,
                            evidence_json=json.dumps(outcome.evidence, sort_keys=True, separators=(",", ":")),
                            reason_code=outcome.reason_code,
                            policy_references_json=json.dumps(outcome.policy_references, sort_keys=True, separators=(",", ":")),
                            approval_references_json=json.dumps(outcome.approval_references, sort_keys=True, separators=(",", ":")),
                            attempt_number=attempt,
                        )
                        session.add(row)
                        session.flush()
                        outcome.verification_id = row.id
                        outcome.verified_at = row.verified_at
                        AuditService.append_in_session(
                            session, execution_id=request.execution_id, event_type="VERIFICATION_PERFORMED",
                            actor_category="system", operation_id=request.operation_id,
                            event_key=f"verification:{row.id}",
                            metadata={"verification_id": str(row.id), "type": outcome.verification_type.value,
                                      "status": outcome.status.value, "reason_code": outcome.reason_code},
                        )
                    if outcome.status != VerificationStatus.INCONCLUSIVE:
                        break
                except SQLAlchemyError:
                    outcome = make_outcome(request, VerificationStatus.INCONCLUSIVE, "VERIFICATION_STORAGE_UNAVAILABLE", [])
                    outcome.attempt_number = attempt
            results.append(outcome or make_outcome(request, VerificationStatus.INCONCLUSIVE, "VERIFICATION_UNAVAILABLE", []))
        return results
