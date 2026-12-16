import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest } from "@/api/client";
import { useAuth } from "@/features/auth/auth-context";
import ExecutionDetailPage from "./execution-detail-page";
import {
  executionQuery,
  executionTraceQuery,
  executionVerificationQuery,
} from "./execution-queries";

vi.mock("@/api/client", async (original) => ({
  ...(await original<typeof import("@/api/client")>()),
  apiRequest: vi.fn(),
}));
vi.mock("@/features/auth/auth-context", () => ({ useAuth: vi.fn() }));
vi.mock("@/components/shared/copy-button", () => ({
  CopyButton: () => <button type="button">Copy execution ID</button>,
}));

const id = "abcdefab-1234-4234-8234-123456789abc";
const row = {
  execution_id: id,
  customer_id: "12345678-1234-4234-8234-123456789abc",
  status: "PAUSED_FOR_APPROVAL",
  request: "Damaged item",
  current_step: "finalize",
  iterations: 2,
  tool_calls: 1,
  created_at: "2026-12-15T10:00:00Z",
  updated_at: "2026-12-15T10:01:00Z",
  approval_id: id,
  final_response: "<script>window.agentFixtureExecuted=true</script>",
};
const trace = {
  summary: {},
  timeline: [
    {
      event_id: "event-1",
      sequence_number: 1,
      event_type: "EXECUTION_STARTED",
      actor_category: "application",
      metadata: {},
      occurred_at: "2026-12-15T10:00:00Z",
    },
  ],
};
const verification = { execution_id: id, results: [] };

function result(path: string) {
  if (path.includes("/audit/executions/")) return trace;
  if (path.includes("/verification/executions/")) return verification;
  return row;
}

function account(sessionId = "first", role = "CUSTOMER") {
  vi.mocked(useAuth).mockReturnValue({
    state: { status: "authenticated", sessionId, account: { role } },
  } as ReturnType<typeof useAuth>);
}

function mount(path = `/resolution/executions/${id}`) {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = () => (
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/resolution/executions/:executionId" element={<ExecutionDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...render(ui()), ui, cache };
}

describe("basic execution detail", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    account();
    vi.mocked(apiRequest).mockImplementation(async (path) => result(path) as never);
  });

  it("retrieves an actual ID and presents the persisted pause with safe text and explicit refresh", async () => {
    mount();
    expect(await screen.findByRole("region", { name: "Execution outcome" })).toHaveTextContent(
      "Paused for approval",
    );
    expect(screen.getByText(row.final_response)).toBeVisible();
    expect(document.querySelector("script")).toBeNull();
    expect(screen.getByRole("link", { name: "Resolution workspace" })).toHaveAttribute(
      "href",
      "/resolution",
    );
    expect(apiRequest).toHaveBeenCalledWith(`/api/v1/executions/${id}`, {
      signal: expect.any(AbortSignal),
    });
    fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
    await waitFor(() => expect(apiRequest).toHaveBeenCalledTimes(6));
    expect(await screen.findByText("Execution started")).toBeVisible();
  });

  it("gives operators a non-submission exit and preserves their scoped read", async () => {
    account("operator", "APPROVER");
    mount();
    expect(await screen.findByRole("region", { name: "Execution outcome" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Back to overview" })).toHaveAttribute("href", "/");
    expect(screen.queryByRole("link", { name: "Resolution workspace" })).toBeNull();
  });

  it("keeps the authorized overview while audit activity loads and disables duplicate refresh", async () => {
    let completeAudit!: (value: unknown) => void;
    const pendingAudit = new Promise<unknown>((resolve) => {
      completeAudit = resolve;
    });
    vi.mocked(apiRequest).mockImplementation(async (path) =>
      path.includes("/audit/executions/") ? (pendingAudit as never) : (result(path) as never),
    );
    mount();
    expect(await screen.findByText(row.final_response)).toBeVisible();
    expect(screen.getByText("Loading recorded activity")).toBeVisible();
    expect(screen.getByRole("button", { name: "Refresh status" })).toBeDisabled();
    completeAudit(trace);
    expect(await screen.findByText("Execution started")).toBeVisible();
    expect(screen.getByRole("button", { name: "Refresh status" })).toBeEnabled();
  });

  it("does not request malformed IDs", () => {
    mount("/resolution/executions/not-a-uuid");
    expect(screen.getByText("Execution unavailable")).toBeVisible();
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it("conceals missing and unauthorized records and offers a safe ordinary error", async () => {
    vi.mocked(apiRequest).mockRejectedValueOnce(
      new ApiError("not_found", "missing", { status: 404 }),
    );
    const first = mount();
    expect(await screen.findByText("Execution unavailable")).toBeVisible();
    first.unmount();
    vi.mocked(apiRequest).mockRejectedValueOnce(
      new ApiError("unavailable", "unavailable", { status: 503 }),
    );
    mount();
    expect(await screen.findByText("Execution record unavailable")).toBeVisible();
  });

  it("hides a previously loaded record when refresh loses authorization", async () => {
    let auditReads = 0;
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path.includes("/audit/executions/") && ++auditReads > 1)
        throw new ApiError("forbidden", "forbidden", { status: 403 });
      return result(path) as never;
    });
    const { cache } = mount();
    expect(await screen.findByText(row.final_response)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
    expect(await screen.findByText("Execution unavailable")).toBeVisible();
    expect(screen.queryByText(row.final_response)).toBeNull();
    await waitFor(() => {
      expect(cache.getQueryData(executionQuery("first", id).queryKey)).toBeUndefined();
      expect(cache.getQueryData(executionTraceQuery("first", id).queryKey)).toBeUndefined();
      expect(cache.getQueryData(executionVerificationQuery("first", id).queryKey)).toBeUndefined();
    });
    vi.mocked(apiRequest).mockRejectedValue(
      new ApiError("unavailable", "unavailable", { status: 503 }),
    );
    await expect(cache.fetchQuery(executionQuery("first", id))).rejects.toMatchObject({
      status: 503,
    });
    expect(screen.getByText("Execution unavailable")).toBeVisible();
    expect(screen.queryByText(row.final_response)).toBeNull();
  });

  it("keeps the overview and timeline when the independent verification service fails", async () => {
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path.includes("/verification/executions/"))
        throw new ApiError("unavailable", "unavailable", { status: 503 });
      return result(path) as never;
    });
    mount();
    expect(await screen.findByText(row.final_response)).toBeVisible();
    expect(await screen.findByText("Execution started")).toBeVisible();
    expect(await screen.findByText("Independent verification unavailable")).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry verification read" })).toBeVisible();
  });

  it("conceals all protected data when verification authorization is lost", async () => {
    let verificationReads = 0;
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path.includes("/verification/executions/") && ++verificationReads > 1)
        throw new ApiError("forbidden", "forbidden", { status: 403 });
      return result(path) as never;
    });
    const { cache } = mount();
    expect(
      await screen.findByText("No independent verification records were returned.", {
        exact: false,
      }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Refresh verification records" }));
    expect(await screen.findByText("Execution unavailable")).toBeVisible();
    expect(screen.queryByText(row.final_response)).toBeNull();
    await waitFor(() => {
      expect(cache.getQueryData(executionQuery("first", id).queryKey)).toBeUndefined();
      expect(cache.getQueryData(executionTraceQuery("first", id).queryKey)).toBeUndefined();
      expect(cache.getQueryData(executionVerificationQuery("first", id).queryKey)).toBeUndefined();
    });
  });

  it("never displays a previous session's record after account replacement", async () => {
    const mounted = mount();
    expect(await screen.findByText(row.final_response)).toBeVisible();
    account("second");
    vi.mocked(apiRequest).mockResolvedValue({ ...row, final_response: "Second account result" });
    mounted.rerender(mounted.ui());
    expect(await screen.findByText("Second account result")).toBeVisible();
    expect(screen.queryByText(row.final_response)).toBeNull();
  });
});
