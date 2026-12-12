import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useCommandPaletteShortcut } from "./keyboard-shortcuts";

function ShortcutHarness() {
  const [opened, setOpened] = useState(0);
  useCommandPaletteShortcut(() => setOpened((value) => value + 1), true);
  return (
    <div>
      <p>Opened: {opened}</p>
      <input aria-label="Search field" />
      <input aria-label="Password field" type="password" />
      <div aria-label="Editable note" contentEditable />
    </div>
  );
}

describe("global command palette shortcut", () => {
  it("accepts Ctrl/Cmd+K outside editable fields and ignores repeats or IME composition", () => {
    render(<ShortcutHarness />);
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.getByText("Opened: 1")).toBeVisible();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(screen.getByText("Opened: 2")).toBeVisible();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true, repeat: true });
    fireEvent.keyDown(window, { key: "k", ctrlKey: true, isComposing: true });
    expect(screen.getByText("Opened: 2")).toBeVisible();
  });

  it("does not intercept the shortcut while typing or editing content", () => {
    render(<ShortcutHarness />);
    for (const name of ["Search field", "Password field", "Editable note"]) {
      fireEvent.keyDown(screen.getByLabelText(name), { key: "k", ctrlKey: true });
    }
    expect(screen.getByText("Opened: 0")).toBeVisible();
  });
});
