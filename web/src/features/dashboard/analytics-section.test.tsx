import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DashboardAnalyticsResponse } from "@/api/generated";
import type { AuthenticatedAccount } from "@/api/auth";
import { apiRequest } from "@/api/client";
import { AnalyticsSection } from "@/features/dashboard/analytics-section";
import { MemoryRouter } from "react-router";

vi.mock("@/api/client", () => ({ apiRequest: vi.fn() }));

const statuses = [
  "RUNNING",
  "PAUSED_FOR_APPROVAL",
  "COMPLETED",
  "FAILED",
  "NEEDS_CLARIFICATION",
  "REQUIRES_APPROVAL",
  "UNRESOLVED",
  "LIMIT_REACHED",
  "ESCALATED",
  "CANCELLED",
] as const;
const outcomes = ["VERIFIED", "FAILED", "INCONCLUSIVE", "NOT_APPLICABLE"] as const;

function response(rangeDays: 7 | 30 | 90, total = 2): DashboardAnalyticsResponse {
  return {
    range_days: rangeDays,
    start_at: "2026-12-07T00:00:00Z",
    end_at: "2026-12-13T12:00:00Z",
    timezone: "UTC",
    total_executions: total,
    status_distribution: statuses.map((status) => ({
      status,
      count: status === "COMPLETED" ? total - 1 : status === "FAILED" ? 1 : 0,
    })),
    activity: Array.from({ length: rangeDays }, (_, index) => ({
      date: `2026-12-${String(index + 1).padStart(2, "0")}`,
      created_count: index === 0 ? total : 0,
    })),
    recent_executions: [
      {
        execution_id: "4fd7ad88-715d-48dc-9d13-9df4598c93d4",
        status: "COMPLETED",
        created_at: "2026-12-12T08:00:00Z",
        updated_at: "2026-12-12T08:00:00Z",
      },
    ],
    verification_attempts: total === 0 ? 0 : 2,
    verification_outcomes: outcomes.map((status) => ({
      status,
      count: total === 0 ? 0 : status === "VERIFIED" || status === "INCONCLUSIVE" ? 1 : 0,
    })),
  };
}

const account: AuthenticatedAccount = {
  id: "4fd7ad88-715d-48dc-9d13-9df4598c93d4",
  email: "person@example.test",
  role: "CUSTOMER",
  customer_id: "4fd7ad88-715d-48dc-9d13-9df4598c93d4",
};

function mount(sessionId = "session-a", role: AuthenticatedAccount["role"] = "CUSTOMER") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <AnalyticsSection account={{ ...account, role }} sessionId={sessionId} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...result, queryClient };
}

describe("dashboard analytics", () => {
  beforeEach(() => vi.clearAllMocks());

  it("renders role-aware persisted counts and accessible activity details", async () => {
    vi.mocked(apiRequest).mockResolvedValue(response(30));
    mount();

    expect(await screen.findByRole("heading", { name: "My execution activity" })).toBeVisible();
    expect(await screen.findByText("Executions created over time")).toBeVisible();
    expect(screen.getByText("Current status distribution")).toBeVisible();
    expect(screen.getByText("Recent execution activity")).toBeVisible();
    expect(screen.getByText("Verification attempts")).toBeVisible();
    expect(screen.getAllByText("Completed").length).toBeGreaterThan(0);
    expect(screen.getByText(/2 persisted attempt records/)).toBeVisible();
    expect(screen.getByText(/Execution 4fd7ad88/)).toBeVisible();
    expect(screen.getByRole("link", { name: /Execution 4fd7ad88/ })).toHaveAttribute(
      "href",
      "/resolution/executions/4fd7ad88-715d-48dc-9d13-9df4598c93d4",
    );
    expect(apiRequest).toHaveBeenCalledWith(
      "/api/v1/dashboard/analytics",
      expect.objectContaining({
        query: { range_days: 30 },
        signal: expect.any(AbortSignal),
      }),
    );
    fireEvent.click(screen.getByText("View daily activity data"));
    expect(
      screen.getByRole("table", { name: "Execution records created for each UTC date" }),
    ).toBeVisible();
  });

  it("loads a bounded range on keyboard-accessible date selection", async () => {
    vi.mocked(apiRequest).mockImplementation(async (_path, options) => {
      const rangeDays = Number(options?.query?.range_days) as 7 | 30 | 90;
      return response(rangeDays, rangeDays === 7 ? 1 : 2) as never;
    });
    mount("session-range");
    await screen.findByText("2 in the selected 30-day window · UTC dates");

    fireEvent.change(screen.getByLabelText("Date range (UTC)"), { target: { value: "7" } });

    expect(await screen.findByText("1 in the selected 7-day window · UTC dates")).toBeVisible();
    expect(apiRequest).toHaveBeenCalledWith(
      "/api/v1/dashboard/analytics",
      expect.objectContaining({ query: { range_days: 7 } }),
    );
  });

  it("distinguishes successful empty data from an analytics request failure", async () => {
    vi.mocked(apiRequest).mockResolvedValue(response(30, 0));
    mount("session-empty");
    expect(
      await screen.findByRole("heading", { name: "No analytics for this period" }),
    ).toBeVisible();
    expect(screen.getByText(/No executions were created during this period/)).toBeVisible();

    cleanup();
    vi.mocked(apiRequest).mockRejectedValue(new Error("database details must stay private"));
    mount("session-error");
    expect(await screen.findByRole("heading", { name: "Analytics unavailable" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry analytics" })).toBeVisible();
    expect(screen.queryByText("No analytics for this period")).not.toBeInTheDocument();
    expect(screen.queryByText(/database details/)).not.toBeInTheDocument();
  });

  it("allows an explicit safe retry after the analytics request fails", async () => {
    vi.mocked(apiRequest)
      .mockRejectedValueOnce(new Error("private"))
      .mockResolvedValueOnce(response(30, 1));
    mount("session-retry");
    fireEvent.click(await screen.findByRole("button", { name: "Retry analytics" }));
    await waitFor(() =>
      expect(screen.getByText("1 in the selected 30-day window · UTC dates")).toBeVisible(),
    );
    expect(apiRequest).toHaveBeenCalledTimes(2);
  });

  it("shows loading independently and replaces data when the authenticated session changes", async () => {
    let finishRequest!: (result: DashboardAnalyticsResponse) => void;
    vi.mocked(apiRequest).mockImplementation(
      () =>
        new Promise((resolve) => {
          finishRequest = resolve as (result: DashboardAnalyticsResponse) => void;
        }) as never,
    );
    const mounted = mount("session-customer", "CUSTOMER");
    expect(screen.getByRole("status", { name: "Loading analytics" })).toBeVisible();
    finishRequest(response(30, 2));
    await screen.findByText("2 in the selected 30-day window · UTC dates");

    vi.mocked(apiRequest).mockResolvedValue(response(30, 1));
    mounted.rerender(
      <QueryClientProvider client={mounted.queryClient}>
        <MemoryRouter>
          <AnalyticsSection
            account={{ ...account, role: "APPROVER" }}
            sessionId="session-approver"
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Scoped execution activity" })).toBeVisible();
    expect(await screen.findByText("1 in the selected 30-day window · UTC dates")).toBeVisible();
    expect(apiRequest).toHaveBeenCalledTimes(2);
  });
});
