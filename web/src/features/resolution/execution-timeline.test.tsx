import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ExecutionTimeline } from "./execution-timeline";

const occurred_at = "2026-12-15T10:00:00Z";
const events = [
  {
    event_id: "one",
    sequence_number: 1,
    event_type: "TOOL_PROPOSED",
    actor_category: "agent",
    occurred_at,
    metadata: { tool: "get_order", call_id: "call-1", raw_output: "private" },
  },
  {
    event_id: "two",
    sequence_number: 2,
    event_type: "TOOL_RESULT",
    actor_category: "tool",
    occurred_at,
    metadata: { tool: "get_order", success: false, error_code: "NOT_FOUND" },
  },
  {
    event_id: "three",
    sequence_number: 3,
    event_type: "APPROVAL_REQUESTED",
    actor_category: "agent",
    occurred_at: null,
    metadata: { approval_id: "approval-1" },
  },
  {
    event_id: "four",
    sequence_number: 4,
    event_type: "UNKNOWN",
    actor_category: "system",
    occurred_at: null,
    metadata: { tool: "<script>window.agentFixtureExecuted=true</script>" },
  },
];

describe("recorded execution timeline", () => {
  it("keeps sequence, repeated tool events, missing times and unknown types without executing metadata", () => {
    render(<ExecutionTimeline events={events} />);
    const list = screen.getByRole("list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(4);
    expect(
      within(list)
        .getAllByText(/Sequence \d/)
        .map((node) => node.textContent),
    ).toEqual([
      "Sequence 1 · agent",
      "Sequence 2 · tool",
      "Sequence 3 · agent",
      "Sequence 4 · system",
    ]);
    expect(screen.getByText("Unrecognized recorded event")).toBeVisible();
    expect(screen.getAllByText("Timestamp unavailable")).toHaveLength(2);
    const inspectors = screen.getAllByText("Inspect recorded event metadata");
    fireEvent.click(inspectors[3]!);
    expect(screen.getByText("<script>window.agentFixtureExecuted=true</script>")).toBeVisible();
    expect(document.querySelector("script")).toBeNull();
    expect(screen.queryByText("private")).toBeNull();
  });

  it("explains that an empty audit response is incomplete evidence", () => {
    render(<ExecutionTimeline events={[]} />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "does not establish that no operations occurred",
    );
  });
});
