import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest } from "@/api/client";
import {
  getPolicyDocument,
  listPolicyDocuments,
  readinessDescription,
  searchPolicies,
} from "./policy-api";

vi.mock("@/api/client", async (original) => ({
  ...(await original<typeof import("@/api/client")>()),
  apiRequest: vi.fn(),
}));

const signal = new AbortController().signal;

describe("policy API adapter", () => {
  beforeEach(() => vi.resetAllMocks());

  it("uses only supported paths, validates document fields and omits source paths", async () => {
    vi.mocked(apiRequest)
      .mockResolvedValueOnce([
        {
          id: "doc-id",
          policy_identifier: "TEST-1",
          title: "Test policy",
          version: "1.0",
          category: "refund",
          effective_date: "2026-01-01",
          source: "C:/internal/policy.md",
        },
      ] as never)
      .mockResolvedValueOnce({
        policy_identifier: "TEST-1",
        title: "Test policy",
        version: "1.0",
        category: "refund",
        effective_date: "2026-01-01",
        source: "C:/internal/policy.md",
        sections: [
          {
            section_identifier: "rules",
            section_title: "Rules",
            text: "<img src=https://example.test>",
          },
        ],
      } as never);
    const list = await listPolicyDocuments(signal);
    expect(list[0]).toEqual({
      id: "doc-id",
      policy_identifier: "TEST-1",
      title: "Test policy",
      version: "1.0",
      category: "refund",
      effective_date: "2026-01-01",
    });
    const detail = await getPolicyDocument("doc-id", signal);
    expect(detail.sections[0].text).toBe("<img src=https://example.test>");
    expect(JSON.stringify(detail)).not.toContain("C:/internal");
    expect(apiRequest).toHaveBeenNthCalledWith(1, "/api/v1/policy/documents", { signal });
    expect(apiRequest).toHaveBeenNthCalledWith(2, "/api/v1/policy/documents/doc-id", { signal });
  });

  it("rejects malformed list, detail and search responses", async () => {
    vi.mocked(apiRequest)
      .mockResolvedValueOnce({ rows: [] } as never)
      .mockResolvedValueOnce([{ title: "Missing identifiers" }] as never)
      .mockResolvedValueOnce({ sections: "invalid" } as never)
      .mockResolvedValueOnce({ retrieval_status: "matched", results: [{ score: "0.4" }] } as never)
      .mockResolvedValueOnce({ retrieval_status: "unexpected", results: [] } as never);
    await expect(listPolicyDocuments(signal)).rejects.toBeInstanceOf(ApiError);
    await expect(listPolicyDocuments(signal)).rejects.toBeInstanceOf(ApiError);
    await expect(getPolicyDocument("doc-id", signal)).rejects.toBeInstanceOf(ApiError);
    await expect(searchPolicies({ query: "refund rules" }, signal)).rejects.toBeInstanceOf(
      ApiError,
    );
    await expect(searchPolicies({ query: "refund rules" }, signal)).rejects.toBeInstanceOf(
      ApiError,
    );
  });

  it("keeps returned order and raw scores and discards internal unavailable messages", async () => {
    vi.mocked(apiRequest)
      .mockResolvedValueOnce({
        retrieval_status: "matched",
        results: [
          {
            policy_identifier: "TEST-2",
            title: "Second",
            version: "1.0",
            section_identifier: "body",
            section_title: "Body",
            chunk_identifier: "b",
            excerpt: "Second passage",
            score: 0.7,
            source: "C:/internal",
          },
          {
            policy_identifier: "TEST-1",
            title: "First",
            version: "1.0",
            section_identifier: "body",
            section_title: "Body",
            chunk_identifier: "a",
            excerpt: "First passage",
            score: 0.3,
            source: "C:/internal",
          },
        ],
      } as never)
      .mockResolvedValueOnce({
        retrieval_status: "unavailable",
        results: [],
        message: "secret path",
      } as never);
    const result = await searchPolicies({ query: "refund rules" }, signal);
    expect(result.results.map((row) => [row.policy_identifier, row.score])).toEqual([
      ["TEST-2", 0.7],
      ["TEST-1", 0.3],
    ]);
    expect(JSON.stringify(result)).not.toContain("C:/internal");
    expect(apiRequest).toHaveBeenCalledWith("/api/v1/policy/search", {
      method: "POST",
      body: { query: "refund rules" },
      signal,
      timeoutMs: 60_000,
    });
    expect(await searchPolicies({ query: "refund rules" }, signal)).toEqual({
      retrieval_status: "unavailable",
      results: [],
    });
  });

  it("distinguishes actual readiness statuses without inventing a connection claim", () => {
    const base = { embedding_configuration: "configured", index_status: "ready" } as Parameters<
      typeof readinessDescription
    >[0];
    expect(readinessDescription(base)).toBe("Index available for retrieval.");
    expect(readinessDescription({ ...base, embedding_configuration: "missing" })).toContain(
      "not configured",
    );
    expect(readinessDescription({ ...base, index_status: "missing" })).toContain("No policy index");
    expect(readinessDescription({ ...base, index_status: "stale" })).toContain("does not match");
    expect(readinessDescription({ ...base, index_status: "incompatible" })).toContain(
      "incompatible",
    );
  });
});
