import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest, publicStatusRequest } from "@/api/client";
import { useAuth } from "@/features/auth/auth-context";
import ResolutionPage from "./resolution-page";

vi.mock("@/api/client", async (original) => ({
  ...(await original<typeof import("@/api/client")>()),
  apiRequest: vi.fn(),
  publicStatusRequest: vi.fn(),
}));
vi.mock("@/features/auth/auth-context", () => ({ useAuth: vi.fn() }));
vi.mock("@/components/shared/copy-button", () => ({
  CopyButton: () => <button type="button">Copy execution ID</button>,
}));

const customerId = "12345678-1234-4234-8234-123456789abc";
const orderId = "00112233-4455-4677-8899-aabbccddeeff";
const executionId = "abcdefab-1234-4234-8234-123456789abc";
const order = {
  id: orderId,
  order_number: "DEMO-ORDER-REPLACE",
  status: "DELIVERED",
  total_amount_exact: "79.80",
};
const outcome = {
  execution_id: executionId,
  customer_id: customerId,
  status: "PAUSED_FOR_APPROVAL",
  request: "Order DEMO-ORDER-REPLACE: Damaged headset",
  current_step: "finalize",
  iterations: 3,
  tool_calls: 2,
  created_at: "2026-12-15T10:00:00Z",
  updated_at: "2026-12-15T10:01:00Z",
  approval_id: null,
  final_response: "<script>window.executed=true</script>",
};

function account(sessionId = "session-a", role = "CUSTOMER") {
  vi.mocked(useAuth).mockReturnValue({
    state: { status: "authenticated", sessionId, account: { role, customer_id: customerId } },
  } as ReturnType<typeof useAuth>);
}

function stub() {
  vi.mocked(apiRequest).mockImplementation(async (path) => {
    if (path === "/api/v1/resources/me")
      return { id: customerId, name: "Fixture Customer", email: "fixture@example.test" } as never;
    if (path === "/api/v1/resources/orders") return [order] as never;
    if (path.includes("/resources/orders/")) return order as never;
    if (path === "/api/v1/runtime")
      return { execution_mode: "DEMO", agent_execution_status: "available" } as never;
    if (path === "/api/v1/policy/readiness")
      return { embedding_configuration: "configured", index_status: "ready" } as never;
    if (path === "/api/v1/executions") return outcome as never;
    throw new Error(`Unexpected ${path}`);
  });
  vi.mocked(publicStatusRequest).mockResolvedValue({ status: "ok" } as never);
}

function mount(path = "/resolution") {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = () => (
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/resolution" element={<ResolutionPage />} />
          <Route path="/resolution/order/:orderId" element={<ResolutionPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...render(ui()), ui, cache };
}

describe("resolution submission lifecycle", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    account();
    stub();
  });

  it("loads customer and authorized order context without submitting or searching", async () => {
    mount(`/resolution/order/${orderId}`);
    expect(await screen.findByText(/Fixture Customer · fixture@example.test/)).toBeVisible();
    expect(screen.getByRole("option", { name: /DEMO-ORDER-REPLACE/ })).toBeVisible();
    expect(apiRequest).not.toHaveBeenCalledWith("/api/v1/executions", expect.anything());
    expect(apiRequest).not.toHaveBeenCalledWith("/api/v1/policy/search", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Review request" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Describe the issue");
    expect(apiRequest).not.toHaveBeenCalledWith("/api/v1/executions", expect.anything());
  });

  it("shows the exact composed request and submits only once after confirmation", async () => {
    let resolve!: (value: unknown) => void;
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === "/api/v1/executions")
        return new Promise((done) => {
          resolve = done;
        }) as never;
      if (path === "/api/v1/resources/me")
        return { id: customerId, name: "Fixture Customer", email: "fixture@example.test" } as never;
      if (path === "/api/v1/resources/orders") return [order] as never;
      if (path === "/api/v1/runtime")
        return { execution_mode: "DEMO", agent_execution_status: "available" } as never;
      if (path === "/api/v1/policy/readiness")
        return { embedding_configuration: "configured", index_status: "ready" } as never;
      throw new Error(`Unexpected ${path}`);
    });
    mount();
    await screen.findByText(/Fixture Customer · fixture@example.test/);
    fireEvent.change(screen.getByLabelText("Related order (optional)"), {
      target: { value: orderId },
    });
    fireEvent.change(screen.getByLabelText("Issue description"), {
      target: { value: "Damaged headset" },
    });
    expect(apiRequest).not.toHaveBeenCalledWith("/api/v1/executions", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Review request" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Order DEMO-ORDER-REPLACE: Damaged headset")).toBeVisible();
    expect(apiRequest).not.toHaveBeenCalledWith("/api/v1/executions", expect.anything());
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm and submit" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Submitting…" }));
    expect(
      vi.mocked(apiRequest).mock.calls.filter(([path]) => path === "/api/v1/executions"),
    ).toHaveLength(1);
    expect(apiRequest).toHaveBeenCalledWith(
      "/api/v1/executions",
      expect.objectContaining({
        body: { request: "Order DEMO-ORDER-REPLACE: Damaged headset" },
        headers: { "Idempotency-Key": expect.any(String) },
      }),
    );
    resolve(outcome);
    expect(await screen.findByRole("region", { name: "Execution outcome" })).toHaveTextContent(
      "Paused for approval",
    );
    expect(screen.getByText(outcome.final_response)).toBeVisible();
    expect(document.querySelector("script")).toBeNull();
  });

  it("treats a lost response as unknown and never retries automatically", async () => {
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === "/api/v1/executions") throw new ApiError("timeout", "Timed out");
      if (path === "/api/v1/resources/me")
        return { id: customerId, name: "Fixture Customer", email: "fixture@example.test" } as never;
      if (path === "/api/v1/resources/orders") return [order] as never;
      if (path === "/api/v1/runtime")
        return { execution_mode: "DEMO", agent_execution_status: "available" } as never;
      if (path === "/api/v1/policy/readiness")
        return { embedding_configuration: "configured", index_status: "ready" } as never;
      if (path === "/api/v1/executions?limit=10")
        return { items: [], total: 0, limit: 10, offset: 0 } as never;
      throw new Error(`Unexpected ${path}`);
    });
    mount();
    await screen.findByText(/Fixture Customer · fixture@example.test/);
    fireEvent.change(screen.getByLabelText("Issue description"), {
      target: { value: "A damaged item" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review request" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm and submit" }),
    );
    expect(await screen.findByText("Submission outcome unknown")).toBeVisible();
    expect(
      vi.mocked(apiRequest).mock.calls.filter(([path]) => path === "/api/v1/executions"),
    ).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Inspect recent executions" }));
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(
        "/api/v1/executions",
        expect.objectContaining({ query: { limit: 10, offset: 0 } }),
      ),
    );
    expect(
      vi
        .mocked(apiRequest)
        .mock.calls.filter(
          ([path, options]) => path === "/api/v1/executions" && options?.method === "POST",
        ),
    ).toHaveLength(1);
  });

  it("hides the form when authoritative runtime reports the agent unavailable", async () => {
    vi.mocked(apiRequest).mockImplementation(async (path) =>
      path === "/api/v1/runtime"
        ? ({ execution_mode: "LIVE", agent_execution_status: "unavailable" } as never)
        : path === "/api/v1/resources/me"
          ? ({ id: customerId, name: "Fixture Customer", email: "fixture@example.test" } as never)
          : path === "/api/v1/resources/orders"
            ? ([order] as never)
            : ({ embedding_configuration: "missing", index_status: "unconfigured" } as never),
    );
    mount();
    await screen.findByText(/Fixture Customer · fixture@example.test/);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Review request" })).toBeDisabled(),
    );
  });

  it("rejects overlong composed text without truncating or submitting", async () => {
    mount();
    await screen.findByText(/Fixture Customer · fixture@example.test/);
    fireEvent.change(screen.getByLabelText("Issue description"), {
      target: { value: "x".repeat(4001) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review request" }));
    expect(screen.getByRole("alert")).toHaveTextContent("4,000 characters");
    expect(screen.getByLabelText("Issue description")).toHaveValue("x".repeat(4001));
    expect(apiRequest).not.toHaveBeenCalledWith("/api/v1/executions", expect.anything());
  });

  it("does not use an unauthorized order ID carried by the route", async () => {
    mount("/resolution/order/abcdefab-1234-4234-8234-123456789abc");
    await screen.findByText(/Fixture Customer · fixture@example.test/);
    expect(screen.getByRole("button", { name: "Review request" })).toBeDisabled();
    expect(screen.getByText(/This order is unavailable/)).toBeVisible();
    expect(apiRequest).not.toHaveBeenCalledWith("/api/v1/executions", expect.anything());
  });

  it("keeps input after an authoritative validation rejection", async () => {
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === "/api/v1/executions")
        throw new ApiError("validation", "invalid", { status: 422 });
      if (path === "/api/v1/resources/me")
        return { id: customerId, name: "Fixture Customer", email: "fixture@example.test" } as never;
      if (path === "/api/v1/resources/orders") return [order] as never;
      if (path === "/api/v1/runtime")
        return { execution_mode: "DEMO", agent_execution_status: "available" } as never;
      if (path === "/api/v1/policy/readiness")
        return { embedding_configuration: "configured", index_status: "ready" } as never;
      throw new Error(`Unexpected ${path}`);
    });
    mount();
    await screen.findByText(/Fixture Customer · fixture@example.test/);
    fireEvent.change(screen.getByLabelText("Issue description"), {
      target: { value: "A request that server rejects" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review request" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm and submit" }),
    );
    expect(await screen.findByText("Request rejected")).toBeVisible();
    expect(screen.getByLabelText("Issue description")).toHaveValue("A request that server rejects");
    expect(
      vi.mocked(apiRequest).mock.calls.filter(([path]) => path === "/api/v1/executions"),
    ).toHaveLength(1);
  });

  it("rejects a linked-customer mismatch before review", async () => {
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === "/api/v1/resources/me")
        return {
          id: "abcdefab-1234-4234-8234-123456789abc",
          name: "Other",
          email: "other@example.test",
        } as never;
      if (path === "/api/v1/resources/orders") return [order] as never;
      if (path === "/api/v1/runtime")
        return { execution_mode: "DEMO", agent_execution_status: "available" } as never;
      return { embedding_configuration: "configured", index_status: "ready" } as never;
    });
    mount();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Review request" })).toBeDisabled(),
    );
    expect(apiRequest).not.toHaveBeenCalledWith("/api/v1/executions", expect.anything());
  });

  it("ignores a late previous-session submit response after account replacement", async () => {
    let resolve!: (value: unknown) => void;
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === "/api/v1/executions")
        return new Promise((done) => {
          resolve = done;
        }) as never;
      if (path === "/api/v1/resources/me")
        return { id: customerId, name: "Fixture Customer", email: "fixture@example.test" } as never;
      if (path === "/api/v1/resources/orders") return [order] as never;
      if (path === "/api/v1/runtime")
        return { execution_mode: "DEMO", agent_execution_status: "available" } as never;
      return { embedding_configuration: "configured", index_status: "ready" } as never;
    });
    const mounted = mount();
    await screen.findByText(/Fixture Customer · fixture@example.test/);
    fireEvent.change(screen.getByLabelText("Issue description"), {
      target: { value: "First account issue" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review request" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm and submit" }),
    );
    expect(
      vi.mocked(apiRequest).mock.calls.filter(([path]) => path === "/api/v1/executions"),
    ).toHaveLength(1);
    account("second-session");
    mounted.rerender(mounted.ui());
    resolve(outcome);
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Execution outcome" })).toBeNull(),
    );
    expect(screen.getByLabelText("Issue description")).toHaveValue("");
  });

  it("does not restore a pending submission after logout", async () => {
    let resolve!: (value: unknown) => void;
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === "/api/v1/executions")
        return new Promise((done) => {
          resolve = done;
        }) as never;
      if (path === "/api/v1/resources/me")
        return { id: customerId, name: "Fixture Customer", email: "fixture@example.test" } as never;
      if (path === "/api/v1/resources/orders") return [order] as never;
      if (path === "/api/v1/runtime")
        return { execution_mode: "DEMO", agent_execution_status: "available" } as never;
      return { embedding_configuration: "configured", index_status: "ready" } as never;
    });
    const mounted = mount();
    await screen.findByText(/Fixture Customer · fixture@example.test/);
    fireEvent.change(screen.getByLabelText("Issue description"), {
      target: { value: "Pending issue" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review request" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm and submit" }),
    );
    vi.mocked(useAuth).mockReturnValue({ state: { status: "unauthenticated" } } as ReturnType<
      typeof useAuth
    >);
    mounted.rerender(mounted.ui());
    resolve(outcome);
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Execution outcome" })).toBeNull(),
    );
    expect(screen.queryByText("New Resolution")).toBeNull();
  });

  it("hides protected content when a policy authorization read is denied", async () => {
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === "/api/v1/policy/readiness")
        throw new ApiError("forbidden", "denied", { status: 403 });
      if (path === "/api/v1/resources/me")
        return { id: customerId, name: "Fixture Customer", email: "fixture@example.test" } as never;
      if (path === "/api/v1/resources/orders") return [order] as never;
      if (path === "/api/v1/runtime")
        return { execution_mode: "DEMO", agent_execution_status: "available" } as never;
      throw new Error(`Unexpected ${path}`);
    });
    mount();
    expect(await screen.findByText("Resolution access unavailable")).toBeVisible();
    expect(screen.queryByLabelText("Issue description")).toBeNull();
    expect(apiRequest).not.toHaveBeenCalledWith("/api/v1/executions", expect.anything());
  });
});
