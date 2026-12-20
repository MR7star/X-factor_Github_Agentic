import { describe, expect, it, vi } from "vitest";
import { apiRequest } from "@/api/client";
import {
  getVerificationHistory,
  historicalPolicyReferences,
  normalizeVerification,
  operationEvents,
  recoveryEvents,
  safeVerificationChecks,
} from "./execution-evidence";
import type { ExecutionTrace } from "./execution-trace";

vi.mock("@/api/client", async (original) => ({
  ...(await original<typeof import("@/api/client")>()),
  apiRequest: vi.fn(),
}));

const id = "abcdefab-1234-4234-8234-123456789abc";
const record = (overrides: Record<string, unknown> = {}) => ({
  verification_id: "12345678-1234-4234-8234-123456789abc",
  execution_id: id,
  operation_id: null,
  verification_type: "REFUND",
  status: "FAILED",
  reason_code: "MISSING_OPERATION_RECORD",
  attempt_number: 1,
  verified_at: "2026-12-15T10:00:00Z",
  evidence: [
    { matching_rows: 0, amount_minor_units: Number("9007199254740993"), raw_output: "private" },
  ],
  policy_references: [],
  ...overrides,
});

describe("execution-specific verification evidence", () => {
  it("uses the authorized abortable GET and preserves multiple attempts and failure order", async () => {
    vi.mocked(apiRequest).mockResolvedValueOnce({
      execution_id: id,
      results: [record(), record({ status: "VERIFIED", attempt_number: 2 })],
    });
    const signal = new AbortController().signal;
    const result = await getVerificationHistory(id, signal);
    expect(apiRequest).toHaveBeenCalledWith(`/api/v1/verification/executions/${id}`, { signal });
    expect(result.results.map((item) => [item.status, item.attempt_number])).toEqual([
      ["FAILED", 1],
      ["VERIFIED", 2],
    ]);
    expect(safeVerificationChecks(result.results[0]!)).toEqual([
      { label: "matching rows", value: "0" },
    ]);
  });

  it("rejects an unexpected execution identity and withholds unsupported raw payload fields", () => {
    expect(() => normalizeVerification({ execution_id: "other", results: [] }, id)).toThrow();
    const result = normalizeVerification({ execution_id: id, results: [record()] }, id);
    expect(JSON.stringify(safeVerificationChecks(result.results[0]!))).not.toContain("private");
    expect(JSON.stringify(safeVerificationChecks(result.results[0]!))).not.toContain(
      "9007199254740993",
    );
  });

  it("shows exact projected refund amounts while ignoring internal evidence fields", () => {
    const result = normalizeVerification(
      {
        execution_id: id,
        results: [
          record({
            evidence: [
              {
                refund_amount: "92233720368547758.07",
                payment_amount: "56.78",
                idempotency_key: "private",
                amount_minor_units: Number("9223372036854775807"),
              },
            ],
          }),
        ],
      },
      id,
    );
    expect(safeVerificationChecks(result.results[0]!)).toEqual([
      { label: "refund amount", value: "92233720368547758.07" },
      { label: "payment amount", value: "56.78" },
    ]);
  });

  it("keeps a missing attempt number absent and rejects malformed verification identity", () => {
    const result = normalizeVerification(
      {
        execution_id: id,
        results: [
          record({
            attempt_number: null,
            status: "UNRECOGNIZED",
            verified_at: "invalid",
            reason_code: null,
          }),
        ],
      },
      id,
    );
    expect(result.results[0]).toMatchObject({
      attempt_number: null,
      status: "UNRECOGNIZED",
      verified_at: "invalid",
      reason_code: null,
    });
    expect(() =>
      normalizeVerification(
        { execution_id: id, results: [record({ verification_id: "not-a-uuid" })] },
        id,
      ),
    ).toThrow();
    expect(() =>
      normalizeVerification({ execution_id: id, results: [record({ attempt_number: -1 })] }, id),
    ).toThrow();
  });

  it("preserves historical retrieval order and enriches only matching persisted references", () => {
    const ref = {
      policy_identifier: "TEST-POLICY",
      version: "1.0",
      section_identifier: "refunds",
      chunk_identifier: "chunk-a",
    };
    const trace = {
      summary: {},
      timeline: [
        {
          event_id: "1",
          sequence_number: 1,
          event_type: "POLICY_EVIDENCE_RETRIEVED",
          actor_category: "tool",
          metadata: { policy_references: [ref, ref] },
          occurred_at: null,
        },
        {
          event_id: "2",
          sequence_number: 2,
          event_type: "OPERATION_ATTEMPTED",
          actor_category: "agent",
          metadata: {},
          occurred_at: null,
        },
        {
          event_id: "3",
          sequence_number: 3,
          event_type: "OPERATION_COMMITTED",
          actor_category: "tool",
          metadata: {},
          occurred_at: null,
        },
      ],
    } satisfies ExecutionTrace;
    const passage = "Historical passage ".repeat(150);
    const verification = normalizeVerification(
      {
        execution_id: id,
        results: [record({ policy_references: [{ ...ref, excerpt: passage, score: 0.57 }] })],
      },
      id,
    );
    expect(historicalPolicyReferences(trace, verification).map((item) => item.excerpt)).toEqual([
      passage,
      passage,
    ]);
    expect(operationEvents(trace).map((event) => event.event_type)).toEqual([
      "OPERATION_ATTEMPTED",
      "OPERATION_COMMITTED",
    ]);
    expect(recoveryEvents(trace)).toEqual([]);
  });
});
