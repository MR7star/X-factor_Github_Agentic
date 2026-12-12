import { useRef, useState } from "react";
import { MemoryRouter, useLocation } from "react-router";
import { ThemeProvider } from "@/components/shared/theme-provider";
import { CommandPalette } from "@/features/interactions/command-palette";
import type { AuthenticatedAccount } from "@/api/auth";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

const account: AuthenticatedAccount = {
  id: "7a3c60b7-dbc2-42e5-9b2e-38e5ce2e5cda",
  email: "member@example.invalid",
  role: "CUSTOMER",
  customer_id: null,
};

function LocationProbe() {
  const location = useLocation();
  return <output aria-label="Current path">{location.pathname}</output>;
}

function Harness() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <ThemeProvider>
      <MemoryRouter initialEntries={["/"]}>
        <LocationProbe />
        <button ref={triggerRef} type="button" onClick={() => setOpen(true)}>
          Open palette
        </button>
        <CommandPalette
          open={open}
          onOpenChange={setOpen}
          account={account}
          canToggleSidebar={false}
          onToggleSidebar={() => undefined}
          returnFocusRef={triggerRef}
        />
      </MemoryRouter>
    </ThemeProvider>
  );
}

describe("command palette", () => {
  it("searches local commands and navigates through a trusted available route", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Open palette" }));
    expect(
      await screen.findByRole("dialog", { name: "Search actions and navigation" }),
    ).toBeVisible();
    const input = screen.getByRole("combobox", { name: "Search actions and navigation" });
    await user.type(input, "my acc");
    expect(screen.getByRole("option", { name: /Open My Account/ })).toBeVisible();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(screen.getByLabelText("Current path")).toHaveTextContent("/account"),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open palette" }));
    expect(screen.getByRole("combobox", { name: "Search actions and navigation" })).toHaveValue("");
    await user.keyboard("{Escape}");
  });

  it("shows an empty state for unavailable role commands and supports a theme action", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Open palette" }));
    const input = screen.getByRole("combobox", { name: "Search actions and navigation" });
    await user.type(input, "runtime information");
    expect(screen.getByText("No matching commands")).toBeVisible();
    await user.clear(input);
    await user.type(input, "light theme");
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(document.documentElement).toHaveAttribute("data-theme", "light"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
