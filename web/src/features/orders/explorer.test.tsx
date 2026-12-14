import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedRole } from "@/api/auth";
import { ApiError, apiRequest } from "@/api/client";
import type { ResourceOrder } from "@/api/generated";
import { useAuth } from "@/features/auth/auth-context";
import { CustomerProfilePage } from "@/features/customers/profile-page";
import { OrderDetailPage } from "./order-detail-page";
import { OrdersPage } from "./orders-page";

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/client")>()),
  apiRequest: vi.fn(),
}));
vi.mock("@/features/auth/auth-context", () => ({ useAuth: vi.fn() }));
vi.mock("@/components/shared/copy-button", () => ({ CopyButton: () => null }));

const id = "0a000000-0000-4000-8000-000000000001";
const first: ResourceOrder = {
  id,
  order_number: "DEMO-A",
  customer_id: id,
  status: "DELIVERED",
  total_amount: 1,
  total_amount_exact: "92233720368547758.07",
  created_at: "2026-11-01T12:00:00Z",
  updated_at: "2026-11-01T12:00:00Z",
  items: [
    {
      id,
      product_id: id,
      sku: "W-01",
      name: "Desk organizer",
      quantity: 3,
      unit_price: 2,
      unit_price_exact: "19.99",
      subtotal: 6,
      subtotal_exact: "59.97",
    },
  ],
};
const second: ResourceOrder = {
  ...first,
  id: "0a000000-0000-4000-8000-000000000002",
  order_number: "DEMO-B",
  status: "PENDING",
  total_amount_exact: "0.00",
};

function setSession(sessionId = "test-session", role: AuthenticatedRole = "CUSTOMER") {
  vi.mocked(useAuth).mockReturnValue({
    state: {
      status: "authenticated",
      sessionId,
      account: { role, id, email: "signin@example.test", customer_id: id },
    },
  } as ReturnType<typeof useAuth>);
}

function mount(path = "/enterprise/orders") {
  const client = new QueryClient();
  const app = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/enterprise/orders" element={<OrdersPage />} />
          <Route path="/enterprise/orders/:orderId" element={<OrderDetailPage />} />
          <Route path="/enterprise/profile" element={<CustomerProfilePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...render(app()), redraw: app };
}

describe("enterprise explorer", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    setSession();
  });

  it("requests a bounded list, displays exact money, and filters only loaded orders", async () => {
    vi.mocked(apiRequest).mockResolvedValue([first, second]);
    mount();
    expect(await screen.findByText(/Showing 2 of 2 loaded orders/)).toHaveTextContent(
      "Up to 50 recent orders",
    );
    expect(screen.getAllByText(first.total_amount_exact).length).toBeGreaterThan(0);
    expect(screen.getAllByText("0.00").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Search loaded orders"), {
      target: { value: "demo-a" },
    });
    expect(screen.getByText(/Showing 1 of 2 loaded orders/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Status of loaded orders"), {
      target: { value: "PENDING" },
    });
    expect(screen.getByText("No matching orders")).toBeInTheDocument();
    expect(apiRequest).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    fireEvent.change(screen.getByLabelText("Recent order limit"), { target: { value: "100" } });
    await waitFor(() =>
      expect(apiRequest).toHaveBeenLastCalledWith("/api/v1/resources/orders", {
        query: { limit: 100 },
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it("distinguishes list loading and failure from an empty response and retries", async () => {
    vi.mocked(apiRequest)
      .mockRejectedValueOnce(new Error("private failure"))
      .mockResolvedValueOnce([]);
    mount();
    expect(screen.getByRole("status", { name: "Loading orders" })).toBeInTheDocument();
    expect(await screen.findByText("Orders unavailable")).toBeInTheDocument();
    expect(screen.queryByText("No orders to display")).not.toBeInTheDocument();
    expect(screen.queryByText(/private failure/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry orders" }));
    expect(await screen.findByText("No orders to display")).toBeInTheDocument();
  });

  it("loads details by ID and presents exact line values and a back link", async () => {
    vi.mocked(apiRequest).mockResolvedValue(first);
    mount("/enterprise/orders/" + id);
    expect(await screen.findByRole("heading", { name: "Order items" })).toBeInTheDocument();
    expect(screen.getAllByText("19.99").length).toBeGreaterThan(0);
    expect(screen.getAllByText("59.97").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Back to orders" })).toHaveAttribute(
      "href",
      "/enterprise/orders",
    );
    expect(apiRequest).toHaveBeenCalledExactlyOnceWith("/api/v1/resources/orders/" + id, {
      signal: expect.any(AbortSignal),
    });
  });

  it("uses a generic unavailable state for concealed 404s", async () => {
    vi.mocked(apiRequest).mockRejectedValue(
      new ApiError("not_found", "private reason", { status: 404 }),
    );
    mount("/enterprise/orders/" + id);
    expect(await screen.findByText("Order unavailable")).toBeInTheDocument();
    expect(screen.queryByText("private reason")).not.toBeInTheDocument();
  });

  it("does not issue an API request for an invalid order ID", () => {
    mount("/enterprise/orders/invalid");
    expect(screen.getByText("Order unavailable")).toBeInTheDocument();
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it("loads a distinct enterprise profile only for customers", async () => {
    vi.mocked(apiRequest).mockResolvedValue({
      id,
      name: "Enterprise Customer",
      email: "contact@example.test",
      phone: null,
    });
    const view = mount("/enterprise/profile");
    expect(await screen.findByText("contact@example.test")).toBeInTheDocument();
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
    expect(apiRequest).toHaveBeenCalledExactlyOnceWith("/api/v1/resources/me", {
      signal: expect.any(AbortSignal),
    });
    setSession("operator", "APPROVER");
    view.rerender(view.redraw());
    expect(screen.queryByText("contact@example.test")).not.toBeInTheDocument();
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });

  it("cancels previous-session queries and ignores late records", async () => {
    let resolveOld!: (rows: ResourceOrder[]) => void;
    vi.mocked(apiRequest).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
    );
    const view = mount();
    await waitFor(() => expect(apiRequest).toHaveBeenCalledTimes(1));
    const previousSignal = vi.mocked(apiRequest).mock.calls[0][1]?.signal;
    vi.mocked(apiRequest).mockResolvedValueOnce([second]);
    setSession("next-session");
    view.rerender(view.redraw());
    expect((await screen.findAllByText("DEMO-B")).length).toBeGreaterThan(0);
    expect(previousSignal?.aborted).toBe(true);
    resolveOld([first]);
    await waitFor(() => expect(screen.queryByText("DEMO-A")).not.toBeInTheDocument());
  });
});
