import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { normalizeVerification } from "./execution-evidence";
import { ResolutionEvidence, VerificationEvidence } from "./resolution-evidence";
import type { ExecutionTrace } from "./execution-trace";

const id = "abcdefab-1234-4234-8234-123456789abc";
const verification = normalizeVerification(
  {
    execution_id: id,
    results: [
      {
        verification_id: "11111111-1111-4111-8111-111111111111",
        execution_id: id,
        operation_id: null,
        verification_type: "REFUND",
        status: "FAILED",
        reason_code: "MISSING_OPERATION_RECORD",
        attempt_number: 1,
        verified_at: null,
        evidence: [{ matching_rows: 0, raw_output: "private" }],
        policy_references: [],
      },
      {
        verification_id: "22222222-2222-4222-8222-222222222222",
        execution_id: id,
        operation_id: "operation-2",
        verification_type: "REFUND",
        status: "VERIFIED",
        reason_code: null,
        attempt_number: 2,
        verified_at: "2026-12-15T10:00:00Z",
        evidence: [
          {
            payment_id: "payment-2",
            refund_id: "refund-2",
            amount_minor_units: Number("9007199254740993"),
          },
        ],
        policy_references: [],
      },
    ],
  },
  id,
);

const trace: ExecutionTrace = {
  summary: {},
  timeline: [
    {
      event_id: "policy",
      sequence_number: 1,
      event_type: "POLICY_EVIDENCE_RETRIEVED",
      actor_category: "tool",
      metadata: {
        policy_references: [
          { policy_identifier: "TEST-1", version: "2", chunk_identifier: "chunk-1" },
        ],
      },
      occurred_at: null,
    },
    {
      event_id: "operation",
      sequence_number: 2,
      event_type: "OPERATION_COMMITTED",
      actor_category: "tool",
      metadata: { operation: "process_refund" },
      operation_id: "operation-2",
      occurred_at: null,
    },
    {
      event_id: "retry",
      sequence_number: 3,
      event_type: "RETRY_SCHEDULED",
      actor_category: "system",
      metadata: { tool: "get_payment_details", attempt: 1 },
      occurred_at: null,
    },
  ],
};

describe("resolution evidence presentation", () => {
  it("separates historical policy, committed operations and recorded recovery from execution status", () => {
    render(
      <MemoryRouter>
        <ResolutionEvidence trace={trace} verification={verification} status="COMPLETED" />
      </MemoryRouter>,
    );
    expect(screen.getByText("TEST-1")).toBeVisible();
    expect(screen.getByText("Recorded version: 2")).toBeVisible();
    expect(screen.getByRole("link", { name: "Open current policy library" })).toHaveAttribute(
      "href",
      "/policies?identifier=TEST-1",
    );
    expect(screen.getByText("Operation committed")).toBeVisible();
    expect(screen.getByText("Recorded attempt: 1")).toBeVisible();
    expect(screen.queryByText(/independently verified outcome/i)).toBeNull();
  });

  it("shows every verification attempt, safe checks and current scoped resource navigation", () => {
    render(
      <MemoryRouter>
        <VerificationEvidence history={verification} onRetry={() => {}} refreshing={false} />
      </MemoryRouter>,
    );
    expect(screen.getByText("Verification failed")).toBeVisible();
    expect(screen.getByText("Verified")).toBeVisible();
    expect(screen.getByText("Attempt 1", { exact: false })).toBeVisible();
    const inspectors = screen.getAllByText("Inspect recorded verification evidence");
    fireEvent.click(inspectors[1]!);
    expect(screen.getByText("refund-2")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Inspect current refunds for this payment" }),
    ).toHaveAttribute("href", "/enterprise/refunds?payment=payment-2");
    expect(screen.queryByText("private")).toBeNull();
    expect(screen.queryByText("9007199254740993")).toBeNull();
  });

  it("does not infer verification or recovery from empty evidence", () => {
    render(
      <MemoryRouter>
        <ResolutionEvidence
          trace={{ summary: {}, timeline: [] }}
          verification={null}
          status="FAILED"
        />
        <VerificationEvidence
          history={{ execution_id: id, results: [] }}
          onRetry={() => {}}
          refreshing={false}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText(/does not establish that no operation occurred/)).toBeVisible();
    expect(screen.getByText(/absence does not prove recovery never occurred/)).toBeVisible();
    expect(screen.getByText(/not inferred to be pending or passed/)).toBeVisible();
  });
});
