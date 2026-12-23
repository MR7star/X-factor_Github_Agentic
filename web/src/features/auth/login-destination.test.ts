import { describe, expect, it } from "vitest";
import { loginDestination } from "./login-destination";

describe("role-aware login destination", () => {
  it("keeps supported role routes and detail links", () => {
    expect(loginDestination("/approvals?status=pending", "APPROVER")).toBe(
      "/approvals?status=pending",
    );
    expect(loginDestination("/approvals/abc", "ADMIN")).toBe("/approvals/abc");
    expect(loginDestination("/resolution/order/abc", "CUSTOMER")).toBe("/resolution/order/abc");
    expect(loginDestination("/enterprise/orders/abc", "CUSTOMER")).toBe("/enterprise/orders/abc");
    expect(loginDestination("/resolution/executions/abc", "APPROVER")).toBe(
      "/resolution/executions/abc",
    );
  });

  it("falls back for restricted, stale, unknown and external destinations", () => {
    for (const from of ["/approvals", "/approvals/abc", "/enterprise/inventory", "/access-denied"])
      expect(loginDestination(from, "CUSTOMER")).toBe("/");
    expect(loginDestination("/resolution/order/abc", "ADMIN")).toBe("/");
    expect(loginDestination("//example.invalid", "ADMIN")).toBe("/");
    expect(loginDestination("/unknown", "ADMIN")).toBe("/");
  });
});
