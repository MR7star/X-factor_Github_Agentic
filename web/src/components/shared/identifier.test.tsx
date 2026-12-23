import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IdentifierText } from "./identifier";
import { shortenIdentifier } from "./identifier-format";

const uuid = "abcdefab-1234-4234-8234-123456789abc";

describe("identifier presentation", () => {
  it("shortens UUIDs without losing the full accessible value", () => {
    render(<IdentifierText value={uuid} label="execution ID" />);
    expect(shortenIdentifier(uuid)).toBe("abcdefab…789abc");
    expect(screen.getByLabelText(`execution ID: ${uuid}`)).toHaveAttribute("title", uuid);
    expect(screen.getByText(uuid)).toHaveClass("sr-only");
  });

  it("keeps meaningful human-readable references", () => {
    expect(shortenIdentifier("DEMO-ORDER-REPLACE")).toBe("DEMO-ORDER-REPLACE");
  });
});
