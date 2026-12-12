import { useInteractions } from "@/features/interactions/interaction-provider";
import { AuthContext } from "@/features/auth/auth-context";
import type { AuthState } from "@/features/auth/auth-types";
import { InteractionProvider } from "@/features/interactions/interaction-provider";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

function authenticated(sessionId: string, email = "member@example.invalid"): AuthState {
  return {
    status: "authenticated",
    sessionId,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    account: {
      id: "7a3c60b7-dbc2-42e5-9b2e-38e5ce2e5cda",
      email,
      role: "CUSTOMER",
      customer_id: null,
    },
  };
}

function Probe({
  onCapture,
}: {
  onCapture?: (publish: (sessionId: string, title: string) => string | null) => void;
}) {
  const interactions = useInteractions();
  return (
    <div>
      <p>Unread: {interactions.unreadCount}</p>
      <ul>
        {interactions.notifications.map((item) => (
          <li key={item.id}>
            {item.title} {item.read ? "read" : "unread"}
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() =>
          interactions.notify({ severity: "success", title: "Copied", description: "Done" })
        }
      >
        Notify
      </button>
      <button
        type="button"
        onClick={() => {
          interactions.notify({ severity: "success", title: "Copied", description: "Done" });
          interactions.notify({ severity: "success", title: "Copied", description: "Done" });
        }}
      >
        Duplicate notify
      </button>
      <button
        type="button"
        onClick={() => {
          for (let index = 0; index < 55; index += 1) {
            interactions.notify({ severity: "information", title: `Notice ${index}` });
          }
        }}
      >
        Fill history
      </button>
      <button
        type="button"
        onClick={() =>
          onCapture?.((sessionId, title) =>
            interactions.notifyForSession(sessionId, { severity: "information", title }),
          )
        }
      >
        Capture publisher
      </button>
      <button type="button" onClick={interactions.markAllRead}>
        Mark all read
      </button>
      <button type="button" onClick={interactions.clear}>
        Clear
      </button>
    </div>
  );
}

function tree(state: AuthState, onCapture?: Parameters<typeof Probe>[0]["onCapture"]) {
  return (
    <AuthContext.Provider
      value={{ state, login: vi.fn(), logout: vi.fn(async () => ({ serverRevoked: true })) }}
    >
      <InteractionProvider>
        <Probe onCapture={onCapture} />
      </InteractionProvider>
    </AuthContext.Provider>
  );
}

describe("session-local interaction notifications", () => {
  it("creates one toast/history item for duplicate feedback and supports read and clear actions", () => {
    render(tree(authenticated("session-one")));
    fireEvent.click(screen.getByRole("button", { name: "Duplicate notify" }));
    expect(screen.getByText("Unread: 1")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Copied");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Mark all read" }));
    expect(screen.getByText("Unread: 0")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByText("Unread: 0")).toBeVisible();
    expect(screen.queryByText("Copied read")).not.toBeInTheDocument();
  });

  it("bounds history to 50 items and rejects a stale account publisher", () => {
    let captured: ((sessionId: string, title: string) => string | null) | undefined;
    const onCapture = (publish: (sessionId: string, title: string) => string | null) => {
      captured = publish;
    };
    const view = render(tree(authenticated("session-one"), onCapture));
    fireEvent.click(screen.getByRole("button", { name: "Fill history" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(50);
    fireEvent.click(screen.getByRole("button", { name: "Capture publisher" }));
    view.rerender(tree(authenticated("session-two", "other@example.invalid"), onCapture));
    expect(screen.queryByText(/Notice/)).not.toBeInTheDocument();
    expect(captured?.("session-one", "Stale result")).toBeNull();
    expect(screen.getByText("Unread: 0")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Notify" }));
    expect(screen.getByText("Unread: 1")).toBeVisible();
    view.rerender(tree({ status: "session-expired" }, onCapture));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText("Copied")).not.toBeInTheDocument();
    expect(captured?.("session-two", "Late event")).toBeNull();
  });
});
