import { describe, expect, it, vi } from "vitest";
import { apiRequest } from "@/api/client";
import {
  eventLabel,
  getExecutionTrace,
  normalizeTrace,
  safeEventMetadata,
} from "./execution-trace";

vi.mock("@/api/client", async (original) => ({
  ...(await original<typeof import("@/api/client")>()),
  apiRequest: vi.fn(),
}));

const base = {
  event_id: "first",
  sequence_number: 1,
  event_type: "TOOL_RESULT",
  actor_category: "tool",
  occurred_at: "2026-12-15T10:00:00Z",
};

describe("authorized audit event adaptation", () => {
  it("uses the existing scoped audit route and retains backend array order, repeated tools and equal timestamps", async () => {
    const timeline = [
      { ...base, event_id: "first", metadata: { tool: "get_order", success: true } },
      {
        ...base,
        event_id: "second",
        sequence_number: 2,
        metadata: { tool: "get_order", success: false },
      },
    ];
    vi.mocked(apiRequest).mockResolvedValueOnce({ summary: {}, timeline });
    const signal = new AbortController().signal;
    const result = await getExecutionTrace("abcdefab-1234-4234-8234-123456789abc", signal);
    expect(result.timeline.map((row) => row.event_id)).toEqual(["first", "second"]);
    expect(apiRequest).toHaveBeenCalledWith(
      "/api/v1/audit/executions/abcdefab-1234-4234-8234-123456789abc",
      { signal },
    );
  });

  it("retains incomplete events without inventing timestamps or metadata", () => {
    const trace = normalizeTrace({
      summary: {},
      timeline: [{ ...base, occurred_at: undefined, metadata: undefined }],
    });
    expect(trace.timeline[0]?.occurred_at).toBeNull();
    expect(trace.timeline[0]?.metadata).toEqual({});
    expect(eventLabel("UNKNOWN_EVENT")).toBe("Unrecognized recorded event");
  });

  it("allows only known operational fields, preserving exact strings and excluding unsafe nested content", () => {
    const event = {
      ...base,
      metadata: {
        tool: "<script>window.pwned=true</script>",
        success: false,
        amount_exact: "9007199254740993.01",
        amount_cents: Number.MAX_SAFE_INTEGER + 1,
        api_key: "secret",
        raw_output: "secret",
        request: "private",
        policy_references: [{ policy_identifier: "TEST-1", version: "1", excerpt: "private" }],
      },
    };
    const fields = safeEventMetadata(event);
    expect(fields).toContainEqual({ label: "tool", value: "<script>window.pwned=true</script>" });
    expect(fields).toContainEqual({ label: "success", value: "false" });
    expect(fields).toContainEqual({ label: "Policy references", value: "TEST-1 · 1" });
    expect(fields.map((field) => field.value).join(" ")).not.toContain("private");
    expect(fields.map((field) => field.value).join(" ")).not.toContain("secret");
    expect(fields.map((field) => field.value).join(" ")).not.toContain("9007199254740993");
  });
});
