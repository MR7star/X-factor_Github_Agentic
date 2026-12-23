import { AuthContext } from "@/features/auth/auth-context";
import type { AuthState } from "@/features/auth/auth-types";
import { InteractionProvider } from "@/features/interactions/interaction-provider";
import { CopyButton } from "@/components/shared/copy-button";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const sessionState = (sessionId: string): AuthState => ({
  status: "authenticated",
  sessionId,
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  account: {
    id: "7a3c60b7-dbc2-42e5-9b2e-38e5ce2e5cda",
    email: "member@example.invalid",
    role: "CUSTOMER",
    customer_id: null,
  },
});
const previousClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

function Harness({ state = sessionState("copy-session") }: { state?: AuthState }) {
  if (state.status !== "authenticated") throw new Error("Test account must be authenticated");
  return (
    <AuthContext.Provider
      value={{
        state,
        login: vi.fn(),
        logout: vi.fn(async () => ({ serverRevoked: true })),
      }}
    >
      <InteractionProvider>
        <CopyButton value={state.account.email} label="email address" sessionId={state.sessionId} />
      </InteractionProvider>
    </AuthContext.Provider>
  );
}

afterEach(() => {
  if (previousClipboard) Object.defineProperty(navigator, "clipboard", previousClipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
});

describe("copy-to-clipboard control", () => {
  it("reports success only after the clipboard write resolves", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Copy email address" }));
    expect(writeText).toHaveBeenCalledWith("member@example.invalid");
    expect(await screen.findByRole("status")).toHaveTextContent("email address copied");
    expect(screen.getByRole("button", { name: "email address copied" })).toHaveTextContent(
      "Copied",
    );
  });

  it("reports a safe failure without claiming that the value was copied", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockRejectedValue(new Error("private clipboard failure"));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Copy email address" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not copy email address");
    expect(screen.queryByText(/private clipboard failure/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy email address" })).toHaveTextContent("Copy");
  });
});
