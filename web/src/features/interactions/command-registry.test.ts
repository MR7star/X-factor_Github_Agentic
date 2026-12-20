import { describe, expect, it } from "vitest";
import { commandsFor, safeCommandDestination, searchCommands } from "./command-registry";

describe("interaction command registry", () => {
  it("derives only available commands for the verified role", () => {
    const customer = commandsFor("CUSTOMER", false);
    const approver = commandsFor("APPROVER", true);
    const admin = commandsFor("ADMIN", true);
    expect(customer.map(({ id }) => id)).toContain("navigate:overview");
    expect(customer.map(({ id }) => id)).toContain("navigate:account");
    expect(customer.some(({ id }) => id.includes("approval"))).toBe(false);
    expect(approver.some(({ id }) => id.includes("runtime"))).toBe(false);
    expect(admin.some(({ id }) => id.includes("resolution"))).toBe(false);
    expect(customer.every(({ availability }) => availability === "available")).toBe(true);
    expect(customer.some(({ action }) => action === "toggle-sidebar")).toBe(false);
    expect(admin.some(({ action }) => action === "toggle-sidebar")).toBe(true);
  });

  it("searches locally by case-insensitive partial labels and keywords with stable ordering", () => {
    const commands = commandsFor("CUSTOMER", false);
    expect(searchCommands(commands, "MY ACC").map(({ id }) => id)).toEqual(["navigate:account"]);
    expect(searchCommands(commands, "night").map(({ id }) => id)).toEqual(["theme:dark"]);
    expect(searchCommands(commands, "does not exist")).toEqual([]);
    expect(searchCommands(commands, "appearance").map(({ id }) => id)).toEqual([
      "theme:system",
      "theme:light",
      "theme:dark",
      "navigate:settings",
    ]);
  });

  it("accepts only trusted internal route-shaped destinations", () => {
    expect(safeCommandDestination("/account")).toBe("/account");
    expect(safeCommandDestination("//example.invalid")).toBeNull();
    expect(safeCommandDestination("javascript:alert(1)")).toBeNull();
    expect(safeCommandDestination("/\\\\example.invalid")).toBeNull();
    expect(safeCommandDestination(undefined)).toBeNull();
  });
});
