import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest } from "@/api/client";
import type { ResourceProduct } from "@/api/generated";
import { useAuth } from "@/features/auth/auth-context";
import Inventory from "./inventory-page";
import Products from "./products-page";
import Warehouses from "./warehouses-page";
import { readInventory } from "./resource-queries";

vi.mock("@/api/client", async (original) => ({
  ...(await original<typeof import("@/api/client")>()),
  apiRequest: vi.fn(),
}));
vi.mock("@/features/auth/auth-context", () => ({ useAuth: vi.fn() }));
vi.mock("@/components/shared/copy-button", () => ({ CopyButton: () => null }));

const product: ResourceProduct = {
  id: "product-1",
  sku: "SPRING-01",
  name: "Steel spring",
  description: "Long spring",
  unit_price: 1,
  unit_price_exact: "92233720368547758.07",
  is_active: true,
};
const warehouse = {
  id: "warehouse-1",
  name: "North depot",
  location: "North campus",
  created_at: "2026-12-01T12:00:00Z",
};
const stock = {
  product_id: product.id,
  sku: product.sku,
  product_name: product.name,
  warehouse_id: warehouse.id,
  warehouse: warehouse.name,
  available: 0,
  reserved: 4,
};

function session(role: "ADMIN" | "CUSTOMER" | "APPROVER" = "ADMIN", sessionId = "operator-a") {
  vi.mocked(useAuth).mockReturnValue({
    state: {
      status: "authenticated",
      sessionId,
      account: { role, id: sessionId, email: "anonymous@example.test", customer_id: null },
    },
  } as ReturnType<typeof useAuth>);
}

function mount(Component = Products, path = "/enterprise/products") {
  const client = new QueryClient();
  const ui = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Component />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...render(ui()), ui };
}

describe("administrator enterprise resources", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    session();
  });

  it("reads the products endpoint, displays the exact price, and inspects a loaded product without a detail request", async () => {
    vi.mocked(apiRequest).mockResolvedValue([product]);
    mount();
    expect(await screen.findByText("Showing 1 of 1 loaded products.")).toBeInTheDocument();
    expect(screen.getAllByText(product.unit_price_exact).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Inspect Steel spring" })[0]);
    const panel = screen.getByRole("dialog");
    expect(within(panel).getByText(product.description!)).toBeInTheDocument();
    expect(within(panel).getByRole("link", { name: "View product inventory" })).toHaveAttribute(
      "href",
      "/enterprise/inventory?product=product-1",
    );
    expect(apiRequest).toHaveBeenCalledExactlyOnceWith("/api/v1/resources/products", {
      signal: expect.any(AbortSignal),
    });
  });

  it("searches only loaded products and distinguishes no matches from a successful empty list", async () => {
    vi.mocked(apiRequest).mockResolvedValue([product]);
    mount();
    await screen.findByText("Showing 1 of 1 loaded products.");
    fireEvent.change(screen.getByLabelText("Search loaded products"), {
      target: { value: "absent" },
    });
    expect(screen.getByText("No matching records")).toBeVisible();
    expect(apiRequest).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByText("Showing 1 of 1 loaded products.")).toBeVisible();
  });

  it("uses persisted quantities, labels fully reserved stock, and filters by warehouse ID", async () => {
    vi.mocked(apiRequest).mockResolvedValue([stock]);
    mount(Inventory, "/enterprise/inventory?warehouse=warehouse-1");
    expect(await screen.findByText("Showing 1 of 1 loaded inventory records.")).toBeVisible();
    expect(screen.getAllByText("Fully reserved").length).toBeGreaterThan(0);
    expect(screen.getAllByText("0", { exact: true }).length).toBeGreaterThan(0);
    expect(screen.getAllByText("4", { exact: true }).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Warehouse")).toHaveValue("warehouse-1");
    expect(apiRequest).toHaveBeenCalledExactlyOnceWith("/api/v1/resources/inventory", {
      signal: expect.any(AbortSignal),
    });
  });

  it("renders a missing or unsafe quantity as unavailable without changing a genuine zero", async () => {
    expect(
      readInventory([{ ...stock, available: 0, reserved: Number.MAX_SAFE_INTEGER + 1 }])[0],
    ).toMatchObject({ available: 0, reserved: null });
    vi.mocked(apiRequest).mockResolvedValue([{ ...stock, reserved: null }]);
    mount(Inventory, "/enterprise/inventory");
    await screen.findByText("Showing 1 of 1 loaded inventory records.");
    expect(screen.getAllByText("Unavailable", { exact: true }).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Stock status unavailable").length).toBeGreaterThan(0);
  });

  it("reads warehouse fields and links to matching loaded inventory by ID", async () => {
    vi.mocked(apiRequest).mockResolvedValue([warehouse]);
    mount(Warehouses, "/enterprise/warehouses");
    expect(await screen.findByText("Showing 1 of 1 loaded warehouses.")).toBeVisible();
    fireEvent.click(screen.getAllByRole("button", { name: "Inspect North depot" })[0]);
    expect(within(screen.getByRole("dialog")).getByText("North campus")).toBeVisible();
    expect(screen.getByRole("link", { name: "View warehouse inventory" })).toHaveAttribute(
      "href",
      "/enterprise/inventory?warehouse=warehouse-1",
    );
    expect(apiRequest).toHaveBeenCalledExactlyOnceWith("/api/v1/resources/warehouses", {
      signal: expect.any(AbortSignal),
    });
  });

  it("handles loading and sanitized failure, then renders a successful empty retry", async () => {
    vi.mocked(apiRequest)
      .mockRejectedValueOnce(new Error("private details"))
      .mockResolvedValueOnce([]);
    mount(Warehouses, "/enterprise/warehouses");
    expect(screen.getByRole("status", { name: "Loading warehouses" })).toBeVisible();
    expect(await screen.findByRole("alert")).toHaveTextContent("Warehouses unavailable");
    expect(screen.queryByText("private details")).not.toBeInTheDocument();
    expect(screen.queryByText("No records to display")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry warehouses" }));
    expect(await screen.findByText("No records to display")).toBeVisible();
  });

  it("hides prior resource data when a refresh is forbidden", async () => {
    vi.mocked(apiRequest)
      .mockResolvedValueOnce([stock])
      .mockRejectedValueOnce(new ApiError("forbidden", "Forbidden", { status: 403 }));
    mount(Inventory, "/enterprise/inventory");
    await screen.findByText("Showing 1 of 1 loaded inventory records.");
    fireEvent.click(screen.getByRole("button", { name: "Refresh inventory" }));
    await screen.findByRole("alert");
    expect(screen.queryByText("Steel spring")).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "North depot" })).not.toBeInTheDocument();
  });

  it("cancels previous administrator reads and hides the view after a role change", async () => {
    let finish!: (value: ResourceProduct[]) => void;
    vi.mocked(apiRequest).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = mount();
    await waitFor(() => expect(apiRequest).toHaveBeenCalledTimes(1));
    const signal = vi.mocked(apiRequest).mock.calls[0][1]?.signal;
    session("CUSTOMER", "customer-b");
    view.rerender(view.ui());
    expect(signal?.aborted).toBe(true);
    finish([product]);
    await waitFor(() => expect(screen.queryByText("Steel spring")).not.toBeInTheDocument());
    expect(apiRequest).toHaveBeenCalledTimes(1);
    session("APPROVER", "approver-c");
    view.rerender(view.ui());
    expect(screen.queryByRole("heading", { name: "Products" })).not.toBeInTheDocument();
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });
});
