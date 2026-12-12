import { AuthContext } from "@/features/auth/auth-context";
import type { AuthState } from "@/features/auth/auth-types";
import { InteractionProvider, useInteractions } from "@/features/interactions/interaction-provider";
import { NotificationCenter } from "@/components/layout/notification-center";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

const authenticatedState: AuthState = {
  status: "authenticated",
  sessionId: "session-center",
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  account: {
    id: "7a3c60b7-dbc2-42e5-9b2e-38e5ce2e5cda",
    email: "member@example.invalid",
    role: "CUSTOMER",
    customer_id: null,
  },
};

function CreateNotification() {
  const { notify } = useInteractions();
  return (
    <button
      type="button"
      onClick={() =>
        notify({
          severity: "warning",
          title: "Clipboard access needs attention",
          description: "Allow clipboard access and try again.",
        })
      }
    >
      Create current-session notification
    </button>
  );
}

function Harness() {
  return (
    <AuthContext.Provider
      value={{
        state: authenticatedState,
        login: vi.fn(),
        logout: vi.fn(async () => ({ serverRevoked: true })),
      }}
    >
      <InteractionProvider>
        <NotificationCenter />
        <CreateNotification />
      </InteractionProvider>
    </AuthContext.Provider>
  );
}

describe("session notification center", () => {
  it("shows a truthful empty state then supports reading, dismissing and clearing real feedback", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Notifications, 0 unread" }));
    expect(screen.getByRole("dialog", { name: "Notifications" })).toBeVisible();
    expect(screen.getByText("You’re all caught up")).toBeVisible();
    expect(screen.getByText(/Current session only/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Close panel" }));

    await user.click(screen.getByRole("button", { name: "Create current-session notification" }));
    await user.click(screen.getByRole("button", { name: "Notifications, 1 unread" }));
    const notification = screen.getByRole("list", { name: "Session notification history" });
    expect(within(notification).getByText("Clipboard access needs attention")).toBeVisible();
    expect(screen.getByText("Current session only · 1 unread")).toBeVisible();
    await user.click(within(notification).getByRole("button", { name: "Mark as read" }));
    expect(screen.getByText("Current session only · 0 unread")).toBeVisible();
    await user.click(
      within(notification).getByRole("button", {
        name: "Dismiss notification: Clipboard access needs attention",
      }),
    );
    expect(
      within(notification).queryByText("Clipboard access needs attention"),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear notification history" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Close panel" }));
    expect(screen.getByRole("button", { name: "Notifications, 0 unread" })).toBeVisible();
  });
});
