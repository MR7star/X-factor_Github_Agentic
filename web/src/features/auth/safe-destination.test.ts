import { describe, expect, it } from "vitest";
import { safeInternalDestination } from "@/features/auth/safe-destination";

describe("safe internal return destinations", () => {
  it("preserves same-origin paths, query strings and fragments", () => {
    expect(safeInternalDestination("/orders?limit=25#recent")).toBe("/orders?limit=25#recent");
  });

  it.each([
    "https://example.invalid/steal",
    "//example.invalid/steal",
    "/\\example.invalid/steal",
    "/login?from=/orders",
    "javascript:alert(1)",
    null,
    { pathname: "/orders" },
  ])("rejects unsafe return values: %s", (value) => {
    expect(safeInternalDestination(value)).toBeUndefined();
  });
});
