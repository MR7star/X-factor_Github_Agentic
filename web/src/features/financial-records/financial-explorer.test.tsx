import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest } from "@/api/client";
import type { AuthenticatedRole } from "@/api/auth";
import type { ResourcePayment, ResourceRefund } from "@/api/generated";
import { useAuth } from "@/features/auth/auth-context";
import Payments from "./payments-page";
import Refunds from "./refunds-page";

vi.mock("@/api/client", async (original) => ({
  ...(await original<typeof import("@/api/client")>()),
  apiRequest: vi.fn(),
}));
vi.mock("@/features/auth/auth-context", () => ({ useAuth: vi.fn() }));
vi.mock("@/components/shared/copy-button", () => ({ CopyButton: () => null }));

const max = "92233720368547758.07";
const orderId = "00112233-4455-6677-8899-aabbccddeeff";
const payment: ResourcePayment = {
  id: "pay-1",
  order_id: orderId,
  order_number: "ORDER-X",
  amount: 123,
  amount_exact: max,
  status: "CAPTURED",
  created_at: "2026-12-01T14:00:00Z",
  payment_reference: "PAY-PRIMARY",
};
const refund: ResourceRefund = {
  id: "refund-1",
  order_id: orderId,
  payment_id: payment.id,
  amount: 0.01,
  amount_exact: "0.01",
  status: "PROCESSED",
  reason: "Recorded return",
  created_at: "2026-12-02T14:00:00Z",
  refund_reference: "REFUND-FIRST",
};

function session(role: AuthenticatedRole = "CUSTOMER", sessionId = "first") {
  vi.mocked(useAuth).mockReturnValue({
    state: { status: "authenticated", sessionId, account: { role } },
  } as ReturnType<typeof useAuth>);
}

function mount(Component = Payments, path = "/enterprise/payments") {
  const cache = new QueryClient();
  const ui = () => (
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={[path]}>
        <Component />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...render(ui()), ui };
}

function inspect(reference: string) {
  fireEvent.click(screen.getAllByRole("button", { name: `Inspect ${reference}` })[0]);
  return within(screen.getByRole("dialog"));
}

describe("role-scoped financial explorers", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    session();
  });

  it("reads only the authorized payment list and preserves exact money, zero and missing values", async () => {
    vi.mocked(apiRequest).mockResolvedValue([
      payment,
      { ...payment, id: "zero", payment_reference: "PAY-ZERO", amount_exact: "0.00" },
      {
        ...payment,
        id: "unknown",
        payment_reference: "PAY-MISSING",
        amount_exact: null,
        status: "NEW_STATE",
      },
    ]);
    mount();
    const table = within(await screen.findByRole("table", { name: "My Payments" }));
    expect(table.getByText(max)).toBeVisible();
    expect(table.getByText("0.00")).toBeVisible();
    expect(table.getByText("Unavailable")).toBeVisible();
    expect(table.getAllByText("Captured")).toHaveLength(2);
    expect(table.getByText("Unknown status (NEW_STATE)")).toBeVisible();
    expect(
      table
        .getAllByRole("row")
        .slice(1)
        .map((row) => within(row).getAllByRole("cell")[0].textContent),
    ).toEqual(["PAY-PRIMARY", "PAY-ZERO", "PAY-MISSING"]);
    const panel = inspect(payment.payment_reference);
    expect(panel.getByText(max)).toBeVisible();
    expect(panel.getByRole("link", { name: "View related order" })).toHaveAttribute(
      "href",
      `/enterprise/orders/${orderId}`,
    );
    expect(panel.getByRole("link", { name: "View related refunds" })).toHaveAttribute(
      "href",
      "/enterprise/refunds?payment=pay-1",
    );
    expect(apiRequest).toHaveBeenCalledExactlyOnceWith("/api/v1/resources/payments", {
      signal: expect.any(AbortSignal),
    });
  });

  it("keeps multiple refunds separate, preserves the reason and links by payment ID", async () => {
    session("APPROVER");
    vi.mocked(apiRequest).mockResolvedValue([
      refund,
      {
        ...refund,
        id: "refund-2",
        refund_reference: "REFUND-SECOND",
        amount_exact: "0.10",
        status: "APPROVED",
      },
      {
        ...refund,
        id: "refund-3",
        payment_id: "pay-2",
        refund_reference: "REFUND-OTHER",
        amount_exact: max,
      },
      {
        ...refund,
        id: "refund-4",
        payment_id: "pay-2",
        refund_reference: "REFUND-UNAVAILABLE",
        amount_exact: null,
        reason: "",
        order_id: "",
      },
    ]);
    mount(Refunds, "/enterprise/refunds?payment=pay-1&order=" + orderId);
    expect(await screen.findByText("Showing 2 of 4 loaded refunds.")).toBeVisible();
    expect(screen.getByText(/selected payment and order/)).toBeVisible();
    const table = within(screen.getByRole("table", { name: "Scoped Refunds" }));
    expect(table.getByText("0.01")).toBeVisible();
    expect(table.getByText("0.10")).toBeVisible();
    expect(table.getByText("Processed")).toBeVisible();
    expect(table.getByText("Approved")).toBeVisible();
    expect(table.queryByText(max)).toBeNull();
    fireEvent.change(screen.getByLabelText("Refund status"), { target: { value: "PROCESSED" } });
    expect(screen.getByText("Showing 1 of 4 loaded refunds.")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Refund status"), { target: { value: "" } });
    expect(screen.getByText("Showing 2 of 4 loaded refunds.")).toBeVisible();
    const panel = inspect(refund.refund_reference);
    expect(panel.getByText(refund.reason)).toBeVisible();
    expect(panel.getByRole("link", { name: "Find related payment" })).toHaveAttribute(
      "href",
      "/enterprise/payments?payment=pay-1",
    );
    expect(panel.getByRole("link", { name: "View related order" })).toHaveAttribute(
      "href",
      `/enterprise/orders/${orderId}`,
    );
    fireEvent.click(panel.getByRole("button", { name: "Close panel" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(screen.getByText("Showing 4 of 4 loaded refunds.")).toBeVisible();
    expect(table.getByText(max)).toBeVisible();
    expect(table.getByText("Unavailable")).toBeVisible();
    const missingOrder = inspect("REFUND-UNAVAILABLE");
    expect(missingOrder.queryByRole("link", { name: "View related order" })).toBeNull();
    expect(apiRequest).toHaveBeenCalledExactlyOnceWith("/api/v1/resources/refunds", {
      signal: expect.any(AbortSignal),
    });
  });

  it("reports an absent payment only as a loaded-list mismatch and searches loaded records without fetching", async () => {
    vi.mocked(apiRequest).mockResolvedValue([payment]);
    mount(Payments, "/enterprise/payments?payment=missing&status=UNKNOWN");
    expect(await screen.findByText("No matching records")).toBeVisible();
    expect(screen.getByText("Unrecognized status filter")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    fireEvent.change(screen.getByLabelText("Search loaded payments"), {
      target: { value: "order-x" },
    });
    expect(screen.getByText("Showing 1 of 1 loaded payments.")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Search loaded payments"), {
      target: { value: "outside" },
    });
    expect(screen.getByText("No matching records")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByText("Showing 1 of 1 loaded payments.")).toBeVisible();
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403] as const)(
    "discards previously loaded financial data after %i, including on a failed retry",
    async (status) => {
      vi.mocked(apiRequest)
        .mockResolvedValueOnce([payment])
        .mockRejectedValueOnce(
          new ApiError(status === 401 ? "unauthorized" : "forbidden", "private details", {
            status,
          }),
        )
        .mockRejectedValueOnce(new ApiError("unavailable", "private details", { status: 503 }))
        .mockResolvedValueOnce([payment]);
      mount(Payments, "/enterprise/payments?order=" + orderId);
      await screen.findByText("Showing 1 of 1 loaded payments.");
      fireEvent.click(screen.getByRole("button", { name: "Refresh payments" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Records are hidden");
      expect(screen.queryByRole("table")).toBeNull();
      expect(screen.queryByLabelText("Payment status")).toBeNull();
      expect(screen.queryByText(max)).toBeNull();
      expect(screen.queryByText("private details")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Retry payments" }));
      await waitFor(() => expect(apiRequest).toHaveBeenCalledTimes(3));
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Retry payments" })).toBeEnabled(),
      );
      expect(screen.getByRole("alert")).toHaveTextContent("Records are hidden");
      expect(screen.queryByRole("table")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Retry payments" }));
      expect(await screen.findByRole("table", { name: "My Payments" })).toBeVisible();
    },
  );

  it("retains a successful refund list through an ordinary failed refresh and can retry to a true empty state", async () => {
    vi.mocked(apiRequest)
      .mockResolvedValueOnce([refund])
      .mockRejectedValueOnce(new ApiError("unavailable", "private details", { status: 503 }))
      .mockResolvedValueOnce([]);
    mount(Refunds, "/enterprise/refunds");
    expect(screen.getByRole("status", { name: "Loading refunds" })).toBeVisible();
    await screen.findByText("Showing 1 of 1 loaded refunds.");
    fireEvent.click(screen.getByRole("button", { name: "Refresh refunds" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The last loaded records are shown");
    expect(within(screen.getByRole("table")).getByText(refund.refund_reference)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Retry refunds" }));
    expect(await screen.findByText("No records to display")).toBeVisible();
  });

  it("cancels an old payment read and disregards its response after a same-role account switch", async () => {
    let finish!: (rows: ResourcePayment[]) => void;
    vi.mocked(apiRequest)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce([{ ...payment, id: "new-pay", payment_reference: "SECOND-ACCOUNT" }]);
    const view = mount();
    await waitFor(() => expect(apiRequest).toHaveBeenCalledTimes(1));
    const signal = vi.mocked(apiRequest).mock.calls[0][1]?.signal;
    session("CUSTOMER", "second");
    view.rerender(view.ui());
    expect(signal?.aborted).toBe(true);
    finish([payment]);
    await screen.findByRole("table");
    expect(within(screen.getByRole("table")).getByText("SECOND-ACCOUNT")).toBeVisible();
    expect(screen.queryByText(payment.payment_reference)).toBeNull();
  });
});
