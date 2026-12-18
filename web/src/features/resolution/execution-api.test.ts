import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest } from "@/api/client";
import {
  getExecution,
  isExecutionId,
  listExecutions,
  recentExecutionPage,
  submitExecution,
  validateRequest,
} from "./execution-api";

vi.mock("@/api/client", async (original) => ({
  ...(await original<typeof import("@/api/client")>()),
  apiRequest: vi.fn(),
}));

const row = {
  execution_id: "00112233-4455-4677-8899-aabbccddeeff",
  customer_id: "12345678-1234-4234-8234-123456789abc",
  status: "PAUSED_FOR_APPROVAL",
  request: "A damaged product needs replacement.",
  current_step: "finalize",
  iterations: 4,
  tool_calls: 3,
  created_at: "2026-12-15T10:00:00Z",
  updated_at: "2026-12-15T10:01:00Z",
  approval_id: null,
  final_response: "<script>window.executed=true</script>",
};

describe("execution API contract", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(apiRequest).mockResolvedValue(row);
  });

  it("validates the actual 1–4,000 character request constraint without truncation", () => {
    expect(validateRequest("   ")).toMatch(/Describe/);
    expect(validateRequest("x".repeat(4000))).toBeNull();
    expect(validateRequest("x".repeat(4001))).toMatch(/4,000/);
  });

  it("sends only the documented body and server idempotency header", async () => {
    expect(
      await submitExecution("  A damaged product needs replacement.  ", "safe-key-1234"),
    ).toEqual(row);
    expect(apiRequest).toHaveBeenCalledExactlyOnceWith(
      "/api/v1/executions",
      expect.objectContaining({
        method: "POST",
        body: { request: "A damaged product needs replacement." },
        headers: { "Idempotency-Key": "safe-key-1234" },
        timeoutMs: 90_000,
      }),
    );
  });

  it("uses authorized read routes and rejects malformed execution records", async () => {
    const controller = new AbortController();
    expect(isExecutionId(row.execution_id)).toBe(true);
    expect(isExecutionId("not-a-uuid")).toBe(false);
    expect(await getExecution(row.execution_id, controller.signal)).toEqual(row);
    expect(apiRequest).toHaveBeenCalledWith(`/api/v1/executions/${row.execution_id}`, {
      signal: controller.signal,
    });
    vi.mocked(apiRequest).mockResolvedValueOnce({ ...row, execution_id: "bad" });
    await expect(getExecution(row.execution_id)).rejects.toBeInstanceOf(ApiError);
  });

  it("loads bounded recent records for manual inspection after an uncertain outcome", async () => {
    vi.mocked(apiRequest).mockResolvedValueOnce({ items: [row], total: 1, limit: 10, offset: 0 });
    expect((await listExecutions(recentExecutionPage)).items).toEqual([
      {
        execution_id: row.execution_id,
        customer_id: row.customer_id,
        request: row.request,
        status: row.status,
        created_at: row.created_at,
        updated_at: row.updated_at,
        approval_id: row.approval_id,
      },
    ]);
    expect(apiRequest).toHaveBeenCalledWith("/api/v1/executions", {
      query: { limit: 10, offset: 0 },
      signal: undefined,
    });
  });
});
