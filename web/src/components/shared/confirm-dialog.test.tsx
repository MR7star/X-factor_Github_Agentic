import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

describe("reusable confirmation dialog", () => {
  it("requires explicit confirmation and prevents duplicate pending actions", async () => {
    const user = userEvent.setup();
    const action = deferred();
    const onConfirm = vi.fn(() => action.promise);
    render(
      <ConfirmDialog
        trigger={<Button>Request operation</Button>}
        title="Confirm request"
        description="Review this action before continuing."
        confirmLabel="Continue"
        onConfirm={onConfirm}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Request operation" }));
    expect(onConfirm).not.toHaveBeenCalled();
    const confirm = screen.getByRole("button", { name: "Continue" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Working…" })).toBeDisabled();
    action.resolve();
    await screen.findByRole("button", { name: "Request operation" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a safe inline failure and permits retry", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn().mockRejectedValueOnce(new Error("secret backend detail"));
    render(
      <ConfirmDialog
        trigger={<Button>Remove item</Button>}
        title="Confirm removal"
        description="This action would remove the selected item."
        confirmLabel="Remove"
        destructive
        onConfirm={onConfirm}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Remove item" }));
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The action could not be completed.",
    );
    expect(screen.queryByText(/secret backend detail/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("closes from the keyboard and restores focus to its trigger", async () => {
    const user = userEvent.setup();
    render(
      <ConfirmDialog
        trigger={<Button>Open confirmation</Button>}
        title="Review change"
        description="Confirm before continuing."
        confirmLabel="Continue"
        onConfirm={() => undefined}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Open confirmation" });
    await user.click(trigger);
    expect(screen.getByRole("dialog", { name: "Review change" })).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
