from datetime import UTC, date, datetime
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest

from backend.app.agent.contracts import ExecutionStatus, ToolObservation
from backend.app.verification.contracts import VerificationStatus
from backend import gemini_smoke
from backend.gemini_smoke import validate_read_only_smoke_result


def _result(*, status=ExecutionStatus.COMPLETED, tool_calls=1, tool="get_order_status",
            success=True, verification=VerificationStatus.VERIFIED, verified_evidence=True,
            reason_code=None, order_number="DEMO-ORDER-REPLACE"):
    evidence_id = "e1"
    verification_evidence = ([{"historical_evidence_id": evidence_id, "source": "authoritative_database"}]
                             if verified_evidence else [])
    verification_results = [] if verification is None else [{
        "verification_type": "READ_ONLY",
        "status": verification.value,
        "reason_code": reason_code,
        "evidence": verification_evidence,
    }]
    return SimpleNamespace(
        status=status,
        tool_calls=tool_calls,
        observations=[ToolObservation(
            evidence_id=evidence_id, tool=tool, success=success,
            data={"order_number": order_number, "status": "DELIVERED"} if success else None,
        )],
        verification_results=verification_results,
    )


def test_valid_completed_read_only_execution_requires_verified_evidence():
    diagnostics = validate_read_only_smoke_result(_result())

    assert diagnostics["actual_status"] == ExecutionStatus.COMPLETED.value
    assert diagnostics["required_evidence_exists"] is True
    assert diagnostics["failed_conditions"] == []


def test_completed_result_with_unlinked_evidence_is_rejected(capsys):
    diagnostics_result = _result(verified_evidence=False)

    with pytest.raises(RuntimeError, match="failed smoke validation"):
        validate_read_only_smoke_result(diagnostics_result)
    output = capsys.readouterr().out
    assert '"required_evidence_exists": false' in output
    assert "successful_evidence_not_independently_verified" in output


def test_insufficient_or_mutating_tool_execution_is_rejected():
    result = _result(tool_calls=0, tool="process_refund")

    with pytest.raises(RuntimeError, match="failed smoke validation"):
        validate_read_only_smoke_result(result)


def test_verified_result_for_different_order_does_not_satisfy_smoke_objective():
    result = _result(order_number="DEMO-ORDER-OOS")

    with pytest.raises(RuntimeError, match="failed smoke validation"):
        validate_read_only_smoke_result(result)


@pytest.mark.parametrize("verification", [VerificationStatus.FAILED, VerificationStatus.INCONCLUSIVE])
def test_failed_or_inconclusive_verification_is_rejected(verification):
    with pytest.raises(RuntimeError, match="failed smoke validation"):
        validate_read_only_smoke_result(_result(verification=verification, verified_evidence=False,
                                                reason_code="CURRENT_STATE_CHANGED"))


def test_legitimate_order_details_tool_is_accepted_as_alternative():
    diagnostics = validate_read_only_smoke_result(_result(tool="get_order_details"))

    assert diagnostics["tool_names_invoked"] == ["get_order_details"]
    assert diagnostics["required_evidence_exists"] is True


def test_failure_prints_sanitized_diagnostics(capsys):
    result = _result(status=ExecutionStatus.FAILED, verification=VerificationStatus.INCONCLUSIVE,
                     verified_evidence=False, reason_code="api-key:must-not-appear")

    with pytest.raises(RuntimeError):
        validate_read_only_smoke_result(result)

    output = capsys.readouterr().out
    assert '"actual_status": "FAILED"' in output
    assert '"expected_status": "COMPLETED"' in output
    assert '"actual_tool_call_count": 1' in output
    assert '"tool_names_invoked": ["get_order_status"]' in output
    assert '"verification_statuses": ["INCONCLUSIVE"]' in output
    assert '"verification_reason_codes": ["OTHER"]' in output
    assert '"required_evidence_exists": false' in output
    assert '"failed_conditions": [' in output
    assert "api-key:must-not-appear" not in output


def test_smoke_fixture_effective_date_uses_utc_across_local_midnight(monkeypatch):
    instant = datetime(2026, 12, 10, 20, 0, tzinfo=UTC)

    class FrozenDateTime:
        @staticmethod
        def now(tz=None):
            return instant.astimezone(tz) if tz else instant.replace(tzinfo=None)

    monkeypatch.setattr(gemini_smoke, "datetime", FrozenDateTime)

    assert instant.astimezone(ZoneInfo("Asia/Kolkata")).date() == date(2026, 12, 11)
    assert gemini_smoke._utc_effective_date() == date(2026, 12, 10)
