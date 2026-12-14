import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HomePage } from "@/routes/home-page";
import { useAuth } from "@/features/auth/auth-context";
import { MemoryRouter } from "react-router";
import { apiRequest, publicStatusRequest } from "@/api/client";

vi.mock("@/features/auth/auth-context", () => ({ useAuth: vi.fn() }));
// Analytics rendering and request behavior are verified in the focused feature tests.
vi.mock("@/features/dashboard/analytics-section", () => ({ AnalyticsSection: () => null }));
vi.mock("@/api/client", () => ({
  apiRequest: vi.fn(),
  publicStatusRequest: vi.fn(),
  ApiError: class ApiError extends Error {
    status?: number;
  },
}));

const summary = { executions: 3, pending_approvals: 1, orders: 2, payments: 4, refunds: 0 };
const runtime = {
  application_version: "test",
  execution_mode: "DEMO",
  agent_execution_status: "available",
  reasoning_provider: "demo",
  reasoning_model: "deterministic",
  reasoning_configuration: "configured",
  reasoning_connectivity: "not_applicable",
  embedding_provider: "fake",
  embedding_model: "hash",
  embedding_dimension: 384,
  embedding_configuration: "configured",
  embedding_connectivity: "not_applicable",
  policy_index_status: "ready",
  policy_index_ready: true,
  live_ai: false,
};
const analytics = {
  range_days: 30,
  start_at: "2026-12-01T00:00:00Z",
  end_at: "2026-12-13T12:00:00Z",
  timezone: "UTC",
  total_executions: 0,
  status_distribution: [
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
  ].map((status) => ({ status, count: 0 })),
  activity: Array.from({ length: 30 }, (_, index) => ({
    date: `2026-12-${String(index + 1).padStart(2, "0")}`,
    created_count: 0,
  })),
  recent_executions: [],
  verification_attempts: 0,
  verification_outcomes: ["VERIFIED", "FAILED", "INCONCLUSIVE", "NOT_APPLICABLE"].map((status) => ({
    status,
    count: 0,
  })),
};

function mount(role: "CUSTOMER" | "APPROVER" | "ADMIN") {
  vi.mocked(useAuth).mockReturnValue({
    state: {
      status: "authenticated",
      account: { id: "customer-1", email: "person@example.test", role, customer_id: "customer-1" },
      sessionId: `session-${role}`,
      expiresAt: "2099-01-01",
    },
    login: vi.fn(),
    logout: vi.fn(),
  } as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("role dashboards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiRequest).mockImplementation(async (path) =>
      path === "/api/v1/dashboard/summary"
        ? summary
        : path === "/api/v1/dashboard/analytics"
          ? analytics
          : path === "/api/v1/runtime"
            ? runtime
            : ({
                status: "ready",
                retrieval_mode: "demo",
                index_status: "ready",
                index_ready: true,
                embedding_provider: "fake",
                embedding_model: "hash",
                embedding_dimension: 384,
                embedding_configuration: "configured",
                embedding_connectivity: "not_applicable",
              } as never),
    );
    vi.mocked(publicStatusRequest).mockImplementation(async (path) =>
      path === "/health"
        ? { status: "healthy", application: "test", version: "1" }
        : ({ status: "ready", database: "connected" } as never),
    );
  });
  it("renders customer-scoped fields and valid zero without admin runtime details", async () => {
    mount("CUSTOMER");
    expect(await screen.findByRole("heading", { name: "My Overview" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "My Orders" })).toHaveAttribute(
      "href",
      "/enterprise/orders",
    );
    expect(await screen.findByText("3", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("0", { selector: "p" })).toBeInTheDocument();
    expect(screen.queryByText(/LIVE selected/)).not.toBeInTheDocument();
    expect(apiRequest).toHaveBeenCalledWith(
      "/api/v1/dashboard/summary",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });
  it("shows scoped approval metrics and admin runtime without claiming connectivity", async () => {
    mount("APPROVER");
    expect(await screen.findByRole("heading", { name: "Approval Overview" })).toBeInTheDocument();
    expect(await screen.findByText("1", { selector: "p" })).toBeInTheDocument();
    mount("ADMIN");
    expect(await screen.findByRole("heading", { name: "Operations Overview" })).toBeInTheDocument();
    const runtimePanel = await screen.findByRole("region", { name: "AI runtime" });
    expect(runtimePanel).toHaveTextContent("Simulation (DEMO)");
    expect(runtimePanel).toHaveTextContent("Reasoning: Demo / deterministic");
    expect(runtimePanel).toHaveTextContent("Embeddings: Fake / hash · 384 dimensions");
    expect(runtimePanel).toHaveTextContent("Agent execution: Available.");
    expect(apiRequest).toHaveBeenCalledWith(
      "/api/v1/runtime",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });
  it.each([
    ["CUSTOMER", "My Payments", "My Refunds"],
    ["APPROVER", "Scoped Payments", "Scoped Refunds"],
    ["ADMIN", "Payments", "Refunds"],
  ] as const)("links %s dashboard counts without loading financial lists", async (role, a, b) => {
    mount(role);
    expect(
      within(await screen.findByRole("article", { name: "Payments metric" })).getByRole("link", {
        name: a,
      }),
    ).toHaveAttribute("href", "/enterprise/payments");
    expect(
      within(screen.getByRole("article", { name: "Refunds metric" })).getByRole("link", {
        name: b,
      }),
    ).toHaveAttribute("href", "/enterprise/refunds");
    expect(vi.mocked(apiRequest).mock.calls.map(([path]) => path)).not.toContain(
      "/api/v1/resources/payments",
    );
    expect(vi.mocked(apiRequest).mock.calls.map(([path]) => path)).not.toContain(
      "/api/v1/resources/refunds",
    );
  });
});
