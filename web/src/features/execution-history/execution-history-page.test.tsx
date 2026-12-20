import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest } from "@/api/client";
import type { AuthenticatedRole } from "@/api/auth";
import { historyDestination } from "@/components/layout/navigation";
import { useAuth } from "@/features/auth/auth-context";
import { commandsFor } from "@/features/interactions/command-registry";
import { listExecutions, type ExecutionListItem } from "@/features/resolution/execution-api";
import { executionQuery, recentExecutionsQuery } from "@/features/resolution/execution-queries";
import ExecutionHistoryPage from "./execution-history-page";
import { recordedInstant, requestPreview } from "./history-filters";

vi.mock("@/api/client", async (load) => ({
  ...(await load<typeof import("@/api/client")>()),
  apiRequest: vi.fn(),
}));
vi.mock("@/features/auth/auth-context", () => ({ useAuth: vi.fn() }));

const api = vi.mocked(apiRequest);
const customer = "33333333-3333-4333-8333-333333333333";
const approval = "44444444-4444-4444-8444-444444444444";
const first: ExecutionListItem = {
  execution_id: "11111111-1111-4111-8111-111111111111",
  customer_id: customer,
  request: "<script>alert('unsafe')</script>\nDamaged Organizer " + "💬".repeat(200),
  status: "COMPLETED",
  created_at: "2026-01-02T00:30:00+02:00",
  updated_at: "2026-01-02T00:30:00Z",
  approval_id: approval,
};
const second: ExecutionListItem = {
  ...first,
  execution_id: "22222222-2222-4222-8222-222222222222",
  customer_id: "55555555-5555-4555-8555-555555555555",
  request: "Check late delivery",
  status: "PAUSED_FOR_APPROVAL",
  created_at: null,
  updated_at: "unknown date",
  approval_id: null,
};
const page = (items: ExecutionListItem[], total = items.length, offset = 0, limit = 10) => ({
  items,
  total,
  offset,
  limit,
});
const search = () => screen.getByLabelText("Search loaded executions");
const refresh = () => screen.getByRole("button", { name: "Refresh history" });
const visibleText = (pattern: string | RegExp) =>
  screen.getAllByText(pattern).some((node) => node.closest("table") || node.closest("ul"));
function account(role: AuthenticatedRole, sessionId = "history-session") {
  vi.mocked(useAuth).mockReturnValue({
    state: { status: "authenticated", sessionId, account: { role } },
  } as ReturnType<typeof useAuth>);
}

function mount(cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const workspace = (
    <MemoryRouter>
      <QueryClientProvider client={cache}>
        <ExecutionHistoryPage />
      </QueryClientProvider>
    </MemoryRouter>
  );
  const view = render(workspace);
  return {
    ...view,
    cache,
    redraw: () =>
      view.rerender(
        <MemoryRouter>
          <QueryClientProvider client={cache}>
            <ExecutionHistoryPage />
          </QueryClientProvider>
        </MemoryRouter>,
      ),
  };
}

beforeEach(() => {
  api.mockReset();
  account("CUSTOMER");
  api.mockResolvedValue(page([first, second]));
});

describe("execution history", () => {
  it("uses a shared recent cache and preserves ordering, safe text and customer-only fields", async () => {
    const cache = new QueryClient();
    await cache.fetchQuery(recentExecutionsQuery("history-session"));
    const { container } = mount(cache);
    await screen.findByText("2 displayed");
    expect(api).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "My Execution History" })).toBeVisible();
    expect(screen.queryByLabelText("Customer ID")).toBeNull();
    expect(screen.queryByText(/View related approval/)).toBeNull();
    const table = screen.getByRole("table");
    const links = Array.from(table.querySelectorAll("a"));
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      `/resolution/executions/${first.execution_id}`,
      `/verification?execution=${first.execution_id}`,
      `/audit?execution=${first.execution_id}`,
      `/resolution/executions/${second.execution_id}`,
      `/verification?execution=${second.execution_id}`,
      `/audit?execution=${second.execution_id}`,
    ]);
    expect(container.querySelector("script")).toBeNull();
    expect(visibleText(/<script>alert/)).toBe(true);
    expect(visibleText("Not recorded")).toBe(true);
    expect(visibleText("Invalid timestamp")).toBe(true);
  });

  it("combines case-insensitive search, status and UTC creation date without fetching", async () => {
    mount();
    await screen.findByText("2 displayed");
    fireEvent.change(search(), { target: { value: "oRgAnIzEr" } });
    fireEvent.change(screen.getByLabelText("Execution status"), { target: { value: "COMPLETED" } });
    fireEvent.change(screen.getByLabelText("Created on (UTC)"), {
      target: { value: "2026-01-01" },
    });
    expect(screen.getByText("1 displayed")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Created on (UTC)"), {
      target: { value: "2026-01-02" },
    });
    expect(screen.getByText("No matching loaded executions")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(screen.getByText("2 displayed")).toBeVisible();
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("filters operator customer IDs and links only an authoritative approval reference", async () => {
    account("ADMIN");
    mount();
    await screen.findByText("2 displayed");
    expect(screen.getAllByRole("link", { name: /View related approval/ })[0]).toHaveAttribute(
      "href",
      `/approvals/${approval}`,
    );
    fireEvent.change(screen.getByLabelText("Customer ID"), {
      target: { value: second.customer_id },
    });
    expect(screen.getByText("1 displayed")).toBeVisible();
    fireEvent.change(search(), { target: { value: second.customer_id } });
    expect(screen.getByText("1 displayed")).toBeVisible();
    fireEvent.change(search(), { target: { value: customer } });
    expect(screen.getByText("0 displayed")).toBeVisible();
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("requests offset pages and resets offset on a page-size change", async () => {
    api
      .mockResolvedValueOnce(page([first], 11))
      .mockResolvedValueOnce(page([second], 11, 10))
      .mockResolvedValueOnce(page([first, second], 2, 0, 25));
    mount();
    await screen.findByText("Records 1–1 of 11 in scope");
    expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await screen.findByText("Records 11–11 of 11 in scope");
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Executions per page"), { target: { value: "25" } });
    await screen.findByText("Records 1–2 of 2 in scope");
    expect(api.mock.calls.map(([, options]) => options?.query)).toEqual([
      { limit: 10, offset: 0 },
      { limit: 10, offset: 10 },
      { limit: 25, offset: 0 },
    ]);
  });

  it("distinguishes loading, initial error and authorized empty history", async () => {
    api.mockRejectedValueOnce(new ApiError("unavailable", "Secret error", { status: 503 }));
    mount();
    expect(screen.getByRole("status", { name: "Loading execution history" })).toBeVisible();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load execution history");
    expect(screen.queryByText("Secret error")).toBeNull();
    api.mockResolvedValueOnce(page([]));
    fireEvent.click(refresh());
    expect(await screen.findByText("No executions yet")).toBeVisible();
  });

  it.each([403, 404])("conceals and purges records after a background %i", async (status) => {
    const { cache } = mount();
    await screen.findByText("2 displayed");
    fireEvent.change(search(), { target: { value: first.execution_id } });
    const key = recentExecutionsQuery("history-session").queryKey;
    api.mockRejectedValueOnce(new ApiError("unavailable", "Private failure", { status: 503 }));
    fireEvent.click(refresh());
    expect(await screen.findByText("Could not refresh execution history")).toBeVisible();
    expect(screen.getByText("1 displayed")).toBeVisible();
    api.mockRejectedValueOnce(new ApiError("forbidden", "Private response", { status }));
    fireEvent.click(refresh());
    await screen.findByText("Execution history unavailable");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByLabelText("Search loaded executions")).toBeNull();
    await waitFor(() => expect(cache.getQueryData(key)).toBeUndefined());
  });

  it("discards narrowed approver results and cannot restore a removed record on 503", async () => {
    account("APPROVER");
    const { cache } = mount();
    const detailKey = executionQuery("history-session", first.execution_id).queryKey;
    cache.setQueryData(detailKey, {
      ...first,
      current_step: "finalize",
      iterations: 0,
      tool_calls: 0,
      created_at: first.created_at!,
      updated_at: first.updated_at!,
    });
    await screen.findByText("2 displayed");
    fireEvent.change(search(), { target: { value: first.execution_id } });
    api.mockResolvedValueOnce(page([second]));
    fireEvent.click(refresh());
    await screen.findByText("Records 1–1 of 1 in scope");
    expect(search()).toHaveValue("");
    expect(cache.getQueryData(detailKey)).toBeUndefined();
    api.mockRejectedValueOnce(new ApiError("unavailable", "Unavailable", { status: 503 }));
    fireEvent.click(refresh());
    await screen.findByText("Could not refresh execution history");
    expect(screen.queryByText(first.execution_id)).toBeNull();
    expect(visibleText("Check late delivery")).toBe(true);
  });

  it("aborts previous-session history and ignores its late response", async () => {
    let finish!: (value: unknown) => void;
    api.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = mount();
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
    const signal = api.mock.calls[0][1]?.signal;
    api.mockResolvedValueOnce(page([second]));
    account("APPROVER", "other-session");
    view.redraw();
    await screen.findByText("Records 1–1 of 1 in scope");
    expect(signal?.aborted).toBe(true);
    await act(async () => finish(page([first])));
    expect(screen.queryByText(first.execution_id)).toBeNull();
    expect(visibleText("Check late delivery")).toBe(true);
  });

  it("does not reveal cached approver records before revalidation or on an initial 503", async () => {
    account("APPROVER");
    const cache = new QueryClient();
    cache.setQueryData(recentExecutionsQuery("history-session").queryKey, page([first]));
    api.mockRejectedValueOnce(new ApiError("unavailable", "Unavailable", { status: 503 }));
    mount(cache);
    expect(screen.queryByRole("table")).toBeNull();
    await screen.findByText("Could not load execution history");
    expect(screen.queryByText(first.execution_id)).toBeNull();
  });

  it("uses the neutral status fallback and rejects malformed pagination", async () => {
    api.mockResolvedValueOnce(page([{ ...second, status: "WAITING_FOR_IMPORT" }]));
    mount();
    await screen.findByText("1 displayed");
    expect(screen.getAllByText("Unknown status (WAITING_FOR_IMPORT)")[0].parentElement).toHaveClass(
      "bg-muted",
    );
    for (const malformed of [
      null,
      { ...page([]), total: -1 },
      { ...page([]), offset: 7 },
      page([{ ...first, execution_id: "broken" }]),
    ]) {
      api.mockResolvedValueOnce(malformed);
      await expect(listExecutions({ limit: 10, offset: 0 })).rejects.toMatchObject({
        kind: "invalid_response",
      });
    }
  });

  it("bounds previews by code point and requires explicit timestamp offsets", () => {
    expect(requestPreview("  Short\nrequest  ")).toBe("Short\nrequest");
    expect(requestPreview("💬".repeat(161))).toBe("💬".repeat(160) + "…");
    expect(recordedInstant("2026-01-01T23:50:00")).toBeNull();
    expect(recordedInstant("invalidT00:00Z")).toBeNull();
    expect(recordedInstant(first.created_at)?.toISOString()).toBe("2026-01-01T22:30:00.000Z");
  });

  it.each([
    ["CUSTOMER", "My Execution History", "/requests"],
    ["APPROVER", "Scoped Execution History", "/executions"],
    ["ADMIN", "Execution History", "/executions"],
  ] as const)("registers one static %s history destination", (role, label, route) => {
    expect(historyDestination(role)).toMatchObject({ label, route, availability: "available" });
    expect(
      commandsFor(role, true).filter((command) => command.label.includes("Execution History")),
    ).toEqual([expect.objectContaining({ label: `Open ${label}` })]);
  });
});
