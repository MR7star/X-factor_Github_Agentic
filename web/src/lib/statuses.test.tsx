import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StatusBadge } from "@/components/shared/status-badge";
import { getStatusPresentation } from "@/lib/statuses";

describe("status presentation", () => {
  it("maps documented execution, approval, and verification values", () => {
    expect(getStatusPresentation("execution", "PAUSED_FOR_APPROVAL").label).toBe(
      "Paused for approval",
    );
    expect(getStatusPresentation("approval", "APPROVED").label).toBe("Approved");
    expect(getStatusPresentation("verification", "INCONCLUSIVE").tone).toBe("warning");
    expect(getStatusPresentation("verification", "NOT_APPLICABLE").label).toBe("Not applicable");
    expect(getStatusPresentation("execution", "COMPLETED").tone).toBe("success");
  });

  it("renders an accessible neutral fallback for unknown statuses", () => {
    render(<StatusBadge kind="execution" status="new_backend_value" />);
    expect(screen.getByText("Unknown status (NEW_BACKEND_VALUE)")).toBeInTheDocument();
    expect(
      screen.getByText("This status is not recognized by the current interface."),
    ).toBeInTheDocument();
  });

  it("does not label an approved request as completed", () => {
    const approved = getStatusPresentation("approval", "APPROVED");
    expect(approved.label).not.toBe("Completed");
    expect(approved.description).toContain("may still require customer resumption");
  });
});
