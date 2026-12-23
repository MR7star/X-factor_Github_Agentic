import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest } from "@/api/client";
import { useAuth } from "@/features/auth/auth-context";
import PolicyPage from "./policy-page";

vi.mock("@/api/client", async (original) => ({
  ...(await original<typeof import("@/api/client")>()),
  apiRequest: vi.fn(),
}));
vi.mock("@/features/auth/auth-context", () => ({ useAuth: vi.fn() }));

const document = {
  id: "00112233-4455-6677-8899-aabbccddeeff",
  policy_identifier: "TEST-REFUND-001",
  title: "Fictional refund guidance",
  version: "1.0",
  category: "refund",
  effective_date: "2026-01-01",
  source: "refund.md",
};
const evidence = {
  policy_identifier: document.policy_identifier,
  title: document.title,
  version: document.version,
  section_identifier: "partial-refund",
  section_title: "Partial refund",
  chunk_identifier: "abc123",
  excerpt: "<script>window.policyFixtureExecuted=true</script> is untrusted text.",
  score: 0.713142,
  source: "refund.md",
};
const readiness = {
  status: "ready",
  retrieval_mode: "demo",
  index_status: "ready",
  index_ready: true,
  embedding_provider: "fake",
  embedding_model: "fake-hash-v1",
  embedding_dimension: 384,
  embedding_configuration: "configured",
  embedding_connectivity: "not_applicable",
};

function account(sessionId = "session-a") {
  vi.mocked(useAuth).mockReturnValue({
    state: { status: "authenticated", sessionId, account: { role: "CUSTOMER" } },
  } as ReturnType<typeof useAuth>);
}

function mount(path = "/policies") {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = () => (
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={[path]}>
        <PolicyPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...render(ui()), ui, cache };
}

function stub() {
  vi.mocked(apiRequest).mockImplementation(async (path) => {
    if (path === "/api/v1/policy/readiness") return readiness as never;
    if (path === "/api/v1/policy/documents") return [document] as never;
    if (path.includes("/documents/"))
      return {
        ...document,
        sections: [
          {
            section_identifier: "partial-refund",
            section_title: "Partial refund",
            text: evidence.excerpt,
          },
        ],
      } as never;
    if (path === "/api/v1/policy/search")
      return { retrieval_status: "matched", results: [evidence] } as never;
    throw new Error(`Unexpected ${path}`);
  });
}

describe("policy intelligence workspace", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    account();
    stub();
  });

  it("loads authorized metadata without a hidden search and inspects complete safe text", async () => {
    mount();
    expect(await screen.findByText(document.title)).toBeVisible();
    expect(apiRequest).not.toHaveBeenCalledWith("/api/v1/policy/search", expect.anything());
    fireEvent.change(screen.getByLabelText("Filter documents"), { target: { value: "not found" } });
    expect(screen.getByText("No matching documents")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Filter documents"), { target: { value: "refund" } });
    expect(screen.getByText(document.title)).toBeVisible();
    expect(apiRequest).not.toHaveBeenCalledWith("/api/v1/policy/search", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Inspect document" }));
    const panel = await screen.findByRole("dialog");
    expect(await within(panel).findByText(evidence.excerpt)).toBeVisible();
    expect(panel.querySelector("script")).toBeNull();
  });

  it("prefilters the current library from a historical identifier link without semantic search", async () => {
    mount("/policies?identifier=TEST-REFUND-001");
    expect(await screen.findByText(document.title)).toBeVisible();
    expect(screen.getByLabelText("Filter documents")).toHaveValue("TEST-REFUND-001");
    expect(apiRequest).not.toHaveBeenCalledWith("/api/v1/policy/search", expect.anything());
  });

  it("submits exactly one explicit request, labels similarity, and renders untrusted evidence as text", async () => {
    mount();
    await screen.findByText(document.title);
    const input = screen.getByLabelText("Search policy passages");
    fireEvent.change(input, { target: { value: "partial refund" } });
    expect(
      vi.mocked(apiRequest).mock.calls.filter(([path]) => path === "/api/v1/policy/search"),
    ).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Search policies" }));
    const results = await screen.findByRole("region", { name: "Policy search results" });
    expect(within(results).getByText(evidence.excerpt)).toBeVisible();
    fireEvent.click(within(results).getByText("Source details"));
    expect(within(results).getByText("Similarity 0.7131")).toBeVisible();
    expect(results.querySelector("script")).toBeNull();
    expect(
      vi.mocked(apiRequest).mock.calls.filter(([path]) => path === "/api/v1/policy/search"),
    ).toHaveLength(1);
    expect(apiRequest).toHaveBeenCalledWith(
      "/api/v1/policy/search",
      expect.objectContaining({
        method: "POST",
        body: { query: "partial refund" },
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it("does not submit an invalid query and distinguishes a successful zero-result search", async () => {
    vi.mocked(apiRequest).mockImplementation(async (path) =>
      path === "/api/v1/policy/search"
        ? ({ retrieval_status: "no_match", results: [] } as never)
        : path === "/api/v1/policy/readiness"
          ? (readiness as never)
          : ([document] as never),
    );
    mount();
    await screen.findByText(document.title);
    fireEvent.change(screen.getByLabelText("Search policy passages"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Search policies" }));
    expect(screen.getByText("Enter between 3 and 1,000 characters.")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Search policy passages"), {
      target: { value: "unmatched request" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search policies" }));
    expect(await screen.findByText("No relevant passages")).toBeVisible();
  });

  it("cancels an in-flight request and ignores its late response", async () => {
    let resolve!: (value: unknown) => void;
    vi.mocked(apiRequest).mockImplementation((path) =>
      path === "/api/v1/policy/search"
        ? (new Promise((done) => {
            resolve = done;
          }) as never)
        : (Promise.resolve(path === "/api/v1/policy/readiness" ? readiness : [document]) as never),
    );
    mount();
    await screen.findByText(document.title);
    fireEvent.change(screen.getByLabelText("Search policy passages"), {
      target: { value: "partial refund" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search policies" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel search" }));
    resolve({ retrieval_status: "matched", results: [evidence] });
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Search cancelled" })).toBeVisible(),
    );
    expect(screen.queryByText(evidence.excerpt)).toBeNull();
  });

  it("discards protected evidence after authorization loss and cannot restore it on another failure", async () => {
    let searchCount = 0;
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === "/api/v1/policy/readiness") return readiness as never;
      if (path === "/api/v1/policy/documents") return [document] as never;
      if (path === "/api/v1/policy/search") {
        searchCount += 1;
        if (searchCount === 1) return { retrieval_status: "matched", results: [evidence] } as never;
        throw new ApiError("forbidden", "Forbidden", { status: 403 });
      }
      throw new Error("Unexpected path");
    });
    mount();
    await screen.findByText(document.title);
    fireEvent.change(screen.getByLabelText("Search policy passages"), {
      target: { value: "partial refund" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search policies" }));
    expect(await screen.findByText(evidence.excerpt)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Search policies" }));
    expect(await screen.findByText("Policy access unavailable")).toBeVisible();
    expect(screen.queryByText(evidence.excerpt)).toBeNull();
    expect(screen.queryByText(document.title)).toBeNull();
  });

  it("hides the library when its read loses authorization", async () => {
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === "/api/v1/policy/documents")
        throw new ApiError("forbidden", "Forbidden", { status: 403 });
      return readiness as never;
    });
    mount();
    expect(await screen.findByText("Policy access unavailable")).toBeVisible();
    expect(screen.queryByText(document.title)).toBeNull();
    expect(apiRequest).not.toHaveBeenCalledWith("/api/v1/policy/search", expect.anything());
  });

  it("removes a prior account's results when the authenticated session changes", async () => {
    const view = mount();
    await screen.findByText(document.title);
    fireEvent.change(screen.getByLabelText("Search policy passages"), {
      target: { value: "partial refund" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search policies" }));
    expect(await screen.findByText(evidence.excerpt)).toBeVisible();
    account("session-b");
    view.rerender(view.ui());
    expect(screen.queryByText(evidence.excerpt)).toBeNull();
    expect(screen.getByRole("heading", { name: "No search submitted" })).toBeVisible();
  });

  it("keeps a replacement search result when a superseded response arrives late", async () => {
    let resolveOld!: (value: unknown) => void;
    const replacement = {
      ...evidence,
      chunk_identifier: "new-chunk",
      excerpt: "Replacement query evidence.",
    };
    vi.mocked(apiRequest).mockImplementation((path, options) => {
      if (path === "/api/v1/policy/search") {
        const submitted = (options?.body as { query: string }).query;
        return submitted === "old policy query"
          ? (new Promise((done) => {
              resolveOld = done;
            }) as never)
          : (Promise.resolve({ retrieval_status: "matched", results: [replacement] }) as never);
      }
      return Promise.resolve(path === "/api/v1/policy/readiness" ? readiness : [document]) as never;
    });
    mount();
    await screen.findByText(document.title);
    const input = screen.getByLabelText("Search policy passages");
    fireEvent.change(input, { target: { value: "old policy query" } });
    fireEvent.click(screen.getByRole("button", { name: "Search policies" }));
    fireEvent.change(input, { target: { value: "new policy query" } });
    fireEvent.click(screen.getByRole("button", { name: "Search policies" }));
    expect(await screen.findByText(replacement.excerpt)).toBeVisible();
    resolveOld({ retrieval_status: "matched", results: [evidence] });
    await waitFor(() => expect(screen.getByText(replacement.excerpt)).toBeVisible());
    expect(screen.queryByText(evidence.excerpt)).toBeNull();
    expect(screen.getByText("Results for “new policy query”")).toBeVisible();
  });

  it("does not automatically retry an unavailable search but accepts a deliberate retry", async () => {
    let calls = 0;
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === "/api/v1/policy/search") {
        calls += 1;
        return calls === 1
          ? ({ retrieval_status: "unavailable", results: [], message: "internal path" } as never)
          : ({ retrieval_status: "matched", results: [evidence] } as never);
      }
      return path === "/api/v1/policy/readiness" ? (readiness as never) : ([document] as never);
    });
    mount();
    await screen.findByText(document.title);
    fireEvent.change(screen.getByLabelText("Search policy passages"), {
      target: { value: "partial refund" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search policies" }));
    expect(await screen.findByText("Retrieval unavailable")).toBeVisible();
    expect(screen.queryByText("internal path")).toBeNull();
    expect(calls).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Search policies" }));
    expect(await screen.findByText(evidence.excerpt)).toBeVisible();
    expect(calls).toBe(2);
  });

  it("keeps metadata and semantic search independent when the library is empty", async () => {
    vi.mocked(apiRequest).mockImplementation(async (path) =>
      path === "/api/v1/policy/readiness"
        ? (readiness as never)
        : path === "/api/v1/policy/search"
          ? ({ retrieval_status: "matched", results: [evidence] } as never)
          : ([] as never),
    );
    mount();
    expect(await screen.findByText("No active documents")).toBeVisible();
    window.dispatchEvent(new Event("focus"));
    expect(
      vi.mocked(apiRequest).mock.calls.filter(([path]) => path === "/api/v1/policy/search"),
    ).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Search policy passages"), {
      target: { value: "partial refund" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search policies" }));
    expect(await screen.findByText(evidence.excerpt)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Inspect document" })).toBeNull();
  });

  it("offers an explicit retry for a library service failure without hiding availability", async () => {
    let attempts = 0;
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === "/api/v1/policy/readiness") return readiness as never;
      if (path === "/api/v1/policy/documents") {
        attempts += 1;
        if (attempts === 1)
          throw new ApiError("unavailable", "Service unavailable", { status: 503 });
        return [document] as never;
      }
      throw new Error("Unexpected path");
    });
    mount();
    expect(await screen.findByText("Policy library unavailable")).toBeVisible();
    expect(screen.getByText("Index available for retrieval.")).toBeVisible();
    expect(attempts).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Retry library" }));
    expect(await screen.findByText(document.title)).toBeVisible();
    expect(attempts).toBe(2);
  });

  it("prevents a duplicate submit while the same query is in flight", async () => {
    let resolve!: (value: unknown) => void;
    let calls = 0;
    vi.mocked(apiRequest).mockImplementation((path) => {
      if (path === "/api/v1/policy/search") {
        calls += 1;
        return new Promise((done) => {
          resolve = done;
        }) as never;
      }
      return Promise.resolve(path === "/api/v1/policy/readiness" ? readiness : [document]) as never;
    });
    mount();
    await screen.findByText(document.title);
    fireEvent.change(screen.getByLabelText("Search policy passages"), {
      target: { value: "partial refund" },
    });
    const button = screen.getByRole("button", { name: "Search policies" });
    fireEvent.click(button);
    expect(button).toBeDisabled();
    expect(calls).toBe(1);
    resolve({ retrieval_status: "no_match", results: [] });
    expect(await screen.findByText("No relevant passages")).toBeVisible();
  });

  it("maps a rate-limited search to a safe message without an automatic retry", async () => {
    let calls = 0;
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === "/api/v1/policy/search") {
        calls += 1;
        throw new ApiError("rate_limited", "provider secret detail", { status: 429 });
      }
      return path === "/api/v1/policy/readiness" ? (readiness as never) : ([document] as never);
    });
    mount();
    await screen.findByText(document.title);
    fireEvent.change(screen.getByLabelText("Search policy passages"), {
      target: { value: "partial refund" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search policies" }));
    expect(await screen.findByText(/provider is busy or rate limited/i)).toBeVisible();
    expect(screen.queryByText("provider secret detail")).toBeNull();
    expect(calls).toBe(1);
  });

  it("explains timeout and server validation failures without showing provider detail", async () => {
    let calls = 0;
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === "/api/v1/policy/search") {
        calls += 1;
        throw calls === 1
          ? new ApiError("timeout", "internal timeout detail")
          : new ApiError("validation", "internal validation detail", { status: 422 });
      }
      return path === "/api/v1/policy/readiness" ? (readiness as never) : ([document] as never);
    });
    mount();
    await screen.findByText(document.title);
    fireEvent.change(screen.getByLabelText("Search policy passages"), {
      target: { value: "partial refund" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search policies" }));
    expect(
      await screen.findByText("The search timed out. You may try again explicitly."),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Search policies" }));
    expect(
      await screen.findByText("The query was rejected. Use between 3 and 1,000 characters."),
    ).toBeVisible();
    expect(screen.queryByText(/internal .* detail/)).toBeNull();
    expect(calls).toBe(2);
  });

  it("keeps network and server errors safe until the user retries", async () => {
    let calls = 0;
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === "/api/v1/policy/search") {
        calls += 1;
        throw calls === 1
          ? new ApiError("network", "socket detail")
          : new ApiError("server_error", "internal stack detail", { status: 500 });
      }
      return path === "/api/v1/policy/readiness" ? (readiness as never) : ([document] as never);
    });
    mount();
    await screen.findByText(document.title);
    fireEvent.change(screen.getByLabelText("Search policy passages"), {
      target: { value: "partial refund" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search policies" }));
    expect(await screen.findByText("The search service could not be reached.")).toBeVisible();
    expect(calls).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Search policies" }));
    expect(
      await screen.findByText("Policy search is unavailable. You may try again explicitly."),
    ).toBeVisible();
    expect(screen.queryByText(/socket detail|internal stack detail/)).toBeNull();
    expect(calls).toBe(2);
  });

  it("keeps library access when readiness fails and reports index status as unknown", async () => {
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === "/api/v1/policy/readiness")
        throw new ApiError("unavailable", "Index path detail", { status: 503 });
      return [document] as never;
    });
    mount();
    expect(await screen.findByText(document.title)).toBeVisible();
    expect(
      await screen.findByText("Availability check failed. Index status is unknown."),
    ).toBeVisible();
    expect(screen.queryByText("Index path detail")).toBeNull();
  });

  it("handles a removed document without exposing a raw service error", async () => {
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === "/api/v1/policy/readiness") return readiness as never;
      if (path === "/api/v1/policy/documents") return [document] as never;
      throw new ApiError("not_found", "Internal lookup detail", { status: 404 });
    });
    mount();
    await screen.findByText(document.title);
    fireEvent.click(screen.getByRole("button", { name: "Inspect document" }));
    expect(await screen.findByText("Document unavailable")).toBeVisible();
    expect(screen.queryByText("Internal lookup detail")).toBeNull();
  });
});
