import { describe, expect, it } from "vitest";
import { formatExactMoney } from "./money";

describe("canonical exact monetary display", () => {
  it("preserves cents and supported amounts beyond the JavaScript safe integer range", () => {
    for (const value of ["0.00", "0.01", "0.10", "19.99", "92233720368547758.07"]) {
      expect(formatExactMoney(value)).toBe(value);
    }
  });
  it("distinguishes missing amounts from zero", () => {
    expect(formatExactMoney(null)).toBe("Unavailable");
    expect(formatExactMoney(undefined)).toBe("Unavailable");
    expect(formatExactMoney("0.00")).toBe("0.00");
  });
  it("rejects values that are not canonical exact response strings", () => {
    for (const value of ["NaN", "1e2", "1.234", "-1.00", "01.00", "1", ""]) {
      expect(() => formatExactMoney(value)).toThrow();
    }
  });
});
