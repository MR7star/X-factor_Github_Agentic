import { expect, isolatedSession, test } from "./fixtures";
import type { ResourceOrder, ResourcePayment, ResourceRefund } from "../src/api/generated";

test("isolated FastAPI resource scope and exact monetary contracts agree across roles", async ({
  request,
}) => {
  const { accounts } = isolatedSession();
  const sessions: Record<string, { Authorization: string }> = {};
  for (const [role, account] of Object.entries(accounts)) {
    const login = await request.post("/api/v1/auth/login", { data: account });
    expect(login.status()).toBe(200);
    sessions[role] = { Authorization: `Bearer ${(await login.json()).access_token}` };
  }
  const orderSets: Record<string, ResourceOrder[]> = {};
  const totals = new Map([
    ["E2E-A-0", "59.97"],
    ["E2E-B-0", "0.30"],
    ["E2E-B-1", "92233720368547758.07"],
  ]);
  const paymentAmounts = new Map([
    ["E2E-A-0", "19.99"],
    ["E2E-B-0", "0.20"],
    ["E2E-B-1", "92233720368547758.07"],
  ]);
  const refundAmounts = new Map([
    ["e2e-refund-A-0-2", "0.01"],
    ["e2e-refund-A-0-3", "0.10"],
    ["e2e-refund-B-1-2", "0.20"],
    ["e2e-refund-B-1-3", "92233720368547758.07"],
  ]);
  for (const role of ["CUSTOMER", "CUSTOMER_B", "APPROVER", "ADMIN"]) {
    const headers = sessions[role];
    const orders = await request.get("/api/v1/resources/orders", { headers });
    expect(orders.status()).toBe(200);
    const rows = (await orders.json()) as ResourceOrder[];
    orderSets[role] = rows;
    expect(rows).toHaveLength(role === "ADMIN" ? 3 : role === "CUSTOMER_B" ? 2 : 1);
    for (const row of rows) {
      expect(row.total_amount_exact).toBe(totals.get(row.order_number));
      expect(typeof row.total_amount).toBe("number");
    }
    for (const endpoint of ["products", "inventory", "warehouses"]) {
      const response = await request.get(`/api/v1/resources/${endpoint}`, { headers });
      expect(response.status()).toBe(role === "ADMIN" ? 200 : 403);
      if (role !== "ADMIN")
        expect(await response.json()).toEqual({
          detail: "This account is not authorized for this operation.",
        });
    }
    const paymentResponse = await request.get("/api/v1/resources/payments", { headers });
    expect(paymentResponse.status()).toBe(200);
    const payments = (await paymentResponse.json()) as ResourcePayment[];
    const refundResponse = await request.get("/api/v1/resources/refunds", { headers });
    expect(refundResponse.status()).toBe(200);
    const refunds = (await refundResponse.json()) as ResourceRefund[];
    expect(payments.map((row) => row.order_id).sort()).toEqual(rows.map((row) => row.id).sort());
    expect(refunds).toHaveLength(role === "ADMIN" ? 4 : 2);
    for (const payment of payments) {
      expect(rows.some((row) => row.id === payment.order_id)).toBe(true);
      expect(payment.amount_exact).toBe(paymentAmounts.get(payment.order_number));
    }
    for (const refund of refunds) {
      expect(rows.some((row) => row.id === refund.order_id)).toBe(true);
      expect(refund.amount_exact).toBe(refundAmounts.get(refund.refund_reference));
      expect(payments.find((payment) => payment.id === refund.payment_id)?.order_id).toBe(
        refund.order_id,
      );
    }
  }
  expect(orderSets.APPROVER.map((row) => row.id)).toEqual(orderSets.CUSTOMER.map((row) => row.id));
  for (const role of ["CUSTOMER", "APPROVER"]) {
    for (const order of orderSets.CUSTOMER_B) {
      const response = await request.get(`/api/v1/resources/orders/${order.id}`, {
        headers: sessions[role],
      });
      expect(response.status()).toBe(404);
      expect(await response.json()).toEqual({ detail: "Order was not found." });
    }
  }
  expect((await request.get("/api/v1/resources/products")).status()).toBe(401);
  for (const kind of ["payments", "refunds"]) {
    const path = `/api/v1/resources/${kind}`;
    const response = await request.get(path, { headers: sessions.APPROVER_EMPTY });
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual([]);
    expect((await request.get(path)).status()).toBe(401);
  }
});
