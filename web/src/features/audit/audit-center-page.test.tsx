import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest } from "@/api/client";
import { InteractionProvider } from "@/features/interactions/interaction-provider";
import { useAuth } from "@/features/auth/auth-context";
import AuditCenterPage from "./audit-center-page";
import { eventCategory, matchesAudit } from "./audit-filters";

vi.mock("@/api/client", async (load) => ({
  ...(await load<typeof import("@/api/client")>()),
  apiRequest: vi.fn(),
}));
vi.mock("@/features/auth/auth-context", () => ({ useAuth: vi.fn() }));

const execution = "11111111-1111-4111-8111-111111111111";
const event = (type: string, sequence: number, suffix: string) => ({
  event_id: `${suffix}2222222-2222-4222-8222-222222222222`,
  execution_id: execution,
  sequence_number: sequence,
  event_type: type,
  actor_category: "tool",
  metadata: { operation: "process_replacement", raw_output: "private", tool: "replace" },
  operation_id: null,
  correlation_id: null,
  occurred_at: "2026-12-15T10:00:00Z",
});
const timeline = [
  event("TOOL_PROPOSED", 1, "1"),
  event("TOOL_RESULT", 2, "2"),
  event("TOOL_RESULT", 3, "3"),
];
const list = {
  items: [
    {
      execution_id: execution,
      customer_id: "44444444-4444-4444-8444-444444444444",
      status: "COMPLETED",
      request: "Example",
      created_at: null,
      updated_at: null,
      approval_id: null,
    },
  ],
  total: 1,
  limit: 10,
  offset: 0,
};
const api = vi.mocked(apiRequest);

function mount(
  path = "/audit",
  sessionId = "audit-session",
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  vi.mocked(useAuth).mockReturnValue({
    state: { status: "authenticated", sessionId, account: { role: "CUSTOMER" } },
  } as ReturnType<typeof useAuth>);
  return {
    client,
    ...render(
      <MemoryRouter initialEntries={[path]}>
        <QueryClientProvider client={client}>
          <InteractionProvider>
            <AuditCenterPage />
          </InteractionProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    ),
  };
}

beforeEach(() => {
  api.mockReset();
  api.mockImplementation(async (path) =>
    path === "/api/v1/executions" ? list : { summary: { execution_id: execution }, timeline },
  );
});

describe("execution audit center", () => {
  it("discovers authorized executions without an N+1 audit read", async () => {
    mount();
    await screen.findByText("No execution selected");
    expect(api.mock.calls.map(([path]) => path)).toEqual(["/api/v1/executions"]);
    fireEvent.click(screen.getAllByRole("button", { name: /Select execution/ })[0]!);
    expect(await screen.findByText(/3 loaded audit event/)).toBeVisible();
    expect(api.mock.calls.map(([path]) => path)).toEqual([
      "/api/v1/executions",
      `/api/v1/audit/executions/${execution}`,
    ]);
    expect(screen.getAllByText("Tool result recorded")).toHaveLength(2);
    expect(screen.getAllByText(/Sequence [123]/).map((node) => node.textContent)).toEqual([
      "Tool invocation · Sequence 1",
      "Tool result · Sequence 2",
      "Tool result · Sequence 3",
    ]);
    expect(screen.getByRole("link", { name: "Verification Center" })).toHaveAttribute(
      "href",
      `/verification?execution=${execution}`,
    );
  });

  it("filters only loaded events and renders an allow-listed event detail", async () => {
    const { container } = mount(`/audit?execution=${execution}`);
    await screen.findByText(/3 loaded audit event/);
    fireEvent.change(screen.getByLabelText("Event category"), { target: { value: "Tool result" } });
    expect(screen.getByText(/2 matching loaded events/)).toBeVisible();
    fireEvent.change(screen.getByLabelText("Search loaded events"), {
      target: { value: "no match" },
    });
    expect(screen.getByText("No matching loaded events")).toBeVisible();
    expect(api).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain("private");
    expect(container.querySelector("script")).toBeNull();
  });

  it("conceals cached events after a denied refresh and permits new discovery", async () => {
    let reads = 0;
    api.mockImplementation(async (path) => {
      if (path === "/api/v1/executions") return list;
      if (++reads === 1) return { summary: { execution_id: execution }, timeline };
      throw new ApiError("not_found", "private", { status: 404 });
    });
    const { client } = mount(`/audit?execution=${execution}`);
    await screen.findByText(/3 loaded audit event/);
    fireEvent.click(screen.getByRole("button", { name: "Refresh audit" }));
    expect(await screen.findByText("Audit unavailable")).toBeVisible();
    expect(screen.queryByText("Tool result recorded")).toBeNull();
    await waitFor(() =>
      expect(
        client.getQueryData(["session", "audit-session", "executions", "trace", execution]),
      ).toBeUndefined(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Return to authorized discovery" }));
    expect(await screen.findByText("No execution selected")).toBeVisible();
  });

  it("does not retain audit evidence across account replacement", async () => {
    const view = mount(`/audit?execution=${execution}`, "first-session");
    await screen.findByText(/3 loaded audit event/);
    api.mockImplementation(async (path) =>
      path === "/api/v1/executions"
        ? { ...list, items: [], total: 0 }
        : Promise.reject(new ApiError("not_found", "private", { status: 404 })),
    );
    vi.mocked(useAuth).mockReturnValue({
      state: {
        status: "authenticated",
        sessionId: "second-session",
        account: { role: "CUSTOMER" },
      },
    } as ReturnType<typeof useAuth>);
    view.rerender(
      <MemoryRouter initialEntries={[`/audit?execution=${execution}`]}>
        <QueryClientProvider client={view.client}>
          <InteractionProvider>
            <AuditCenterPage />
          </InteractionProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
    expect(screen.queryByText("Tool result recorded")).toBeNull();
    expect(await screen.findByText("Audit unavailable")).toBeVisible();
  });

  it("distinguishes empty events, service failures and invalid deep links", async () => {
    api.mockImplementation(async (path) =>
      path === "/api/v1/executions" ? list : { summary: { execution_id: execution }, timeline: [] },
    );
    const view = mount(`/audit?execution=${execution}`);
    expect(await screen.findByText("No audit events returned")).toBeVisible();
    view.unmount();
    api.mockImplementation(async (path) =>
      path === "/api/v1/executions"
        ? list
        : Promise.reject(new ApiError("unavailable", "private", { status: 503 })),
    );
    const failure = mount(`/audit?execution=${execution}`);
    expect(await screen.findByText("Audit service unavailable")).toBeVisible();
    expect(screen.queryByText("private")).toBeNull();
    failure.unmount();
    api.mockClear();
    mount("/audit?execution=bad-id");
    expect(await screen.findByText("Invalid execution identifier")).toBeVisible();
    expect(api.mock.calls.map(([path]) => path)).toEqual(["/api/v1/executions"]);
  });

  it("classifies operation stages without inferring a commit and keeps unknown types neutral", () => {
    expect(eventCategory("TOOL_PROPOSED")).toBe("Tool invocation");
    expect(eventCategory("OPERATION_ATTEMPTED")).toBe("Attempted operation");
    expect(eventCategory("OPERATION_COMMITTED")).toBe("Committed operation");
    expect(eventCategory("UNRECOGNIZED")).toBe("Other");
    expect(matchesAudit({ ...timeline[0], event_type: "UNRECOGNIZED" }, "", "Other")).toBe(true);
  });
});
