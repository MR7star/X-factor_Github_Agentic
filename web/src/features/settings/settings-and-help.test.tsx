import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest, publicStatusRequest } from "@/api/client";
import { useTheme } from "@/components/shared/theme-provider";
import { useAuth } from "@/features/auth/auth-context";
import HelpPage from "./help-page";
import SettingsPage from "./settings-page";

vi.mock("@/api/client", async (load) => ({
  ...(await load<typeof import("@/api/client")>()),
  apiRequest: vi.fn(),
  publicStatusRequest: vi.fn(),
}));
vi.mock("@/features/auth/auth-context", () => ({ useAuth: vi.fn() }));
vi.mock("@/components/shared/theme-provider", () => ({ useTheme: vi.fn() }));

const runtime = {
  execution_mode: "DEMO",
  reasoning_provider: "demo",
  reasoning_model: "demo",
  reasoning_configuration: "configured",
  reasoning_connectivity: "not_tested",
  embedding_provider: "fake",
  embedding_model: "fake",
  embedding_dimension: 8,
  embedding_configuration: "configured",
  embedding_connectivity: "not_tested",
  agent_execution_status: "available",
};
const logout = vi.fn(async () => ({ serverRevoked: true }));
const setTheme = vi.fn();
const api = vi.mocked(apiRequest);
const publicStatus = vi.mocked(publicStatusRequest);

function account(
  role: "CUSTOMER" | "APPROVER" | "ADMIN",
  email = `${role.toLowerCase()}@example.test`,
) {
  vi.mocked(useAuth).mockReturnValue({
    state: {
      status: "authenticated",
      sessionId: email,
      expiresAt: "2026-12-25T10:00:00Z",
      account: {
        id: "11111111-1111-4111-8111-111111111111",
        email,
        role,
        customer_id: role === "CUSTOMER" ? "22222222-2222-4222-8222-222222222222" : null,
      },
    },
    logout,
    login: vi.fn(async () => null),
  } as ReturnType<typeof useAuth>);
}

function mount(page: "settings" | "help") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={[`/${page}`]}>
      <QueryClientProvider client={client}>
        {page === "settings" ? <SettingsPage /> : <HelpPage />}
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  api.mockReset();
  publicStatus.mockReset();
  logout.mockClear();
  setTheme.mockClear();
  publicStatus.mockResolvedValue({ status: "ready", database: "connected" });
  api.mockResolvedValue(runtime);
  vi.mocked(useTheme).mockReturnValue({ theme: "dark", resolvedTheme: "dark", setTheme });
});

describe("settings and help", () => {
  it("shows customer identity, local appearance and readiness without requesting admin runtime", async () => {
    account("CUSTOMER");
    mount("settings");
    expect(screen.getByText("customer@example.test")).toBeVisible();
    expect(screen.getByText("22222222-2222-4222-8222-222222222222")).toBeVisible();
    expect(screen.getByRole("button", { name: /Dark/ })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: /Light/ }));
    expect(setTheme).toHaveBeenCalledWith("light");
    expect(await screen.findByText("Database ready")).toBeVisible();
    expect(publicStatus).toHaveBeenCalledWith("/health/ready", expect.any(AbortSignal));
    expect(api).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it("shows non-secret runtime metadata only to an administrator", async () => {
    account("ADMIN");
    mount("settings");
    expect(await screen.findByText(/Execution mode: Simulation/)).toBeVisible();
    expect(api).toHaveBeenCalledWith("/api/v1/runtime", { signal: expect.any(AbortSignal) });
    expect(screen.queryByText(/api.key|secret/i)).toBeNull();
  });

  it("keeps a new account's identity separate and hides runtime for an approver", async () => {
    account("ADMIN", "first@example.test");
    const view = mount("settings");
    expect(await screen.findByText("first@example.test")).toBeVisible();
    view.unmount();
    api.mockClear();
    account("APPROVER", "second@example.test");
    mount("settings");
    expect(await screen.findByText("second@example.test")).toBeVisible();
    expect(screen.queryByText("first@example.test")).toBeNull();
    expect(screen.queryByText("Runtime information")).toBeNull();
    expect(api).not.toHaveBeenCalled();
  });

  it("gives customers resume and cancellation guidance without an approval decision link", () => {
    account("CUSTOMER");
    mount("help");
    expect(screen.getByText(/You cannot approve your own request/)).toBeVisible();
    expect(screen.getByRole("link", { name: "New Resolution" })).toHaveAttribute(
      "href",
      "/resolution",
    );
    expect(screen.queryByRole("link", { name: "Human Approval Center" })).toBeNull();
    expect(
      screen.getByText(/completion does not automatically mean verified success/i),
    ).toBeVisible();
    expect(api).not.toHaveBeenCalled();
  });

  it("guides operators to authorized approval and audit workspaces", () => {
    account("APPROVER");
    mount("help");
    expect(screen.getByRole("link", { name: "Human Approval Center" })).toHaveAttribute(
      "href",
      "/approvals",
    );
    expect(screen.getByRole("link", { name: "Audit Center" })).toHaveAttribute("href", "/audit");
    expect(screen.queryByRole("link", { name: "New Resolution" })).toBeNull();
  });
});
