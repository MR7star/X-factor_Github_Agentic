import { useEffect } from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest, getMemoryAccessToken } from "@/api/client";
import { queryKeys } from "@/api/query-keys";
import { ThemeProvider } from "@/components/shared/theme-provider";
import { AuthProvider } from "@/features/auth/auth-provider";
import { useAuth } from "@/features/auth/auth-context";
import { LoginPage } from "@/features/auth/login-page";
import { PublicOnlyRoute, RequireAuth, RequireRole } from "@/features/auth/route-guards";
import { AccountMenu } from "@/components/layout/account-menu";
import { HomePage } from "@/routes/home-page";
import { NotFoundPage } from "@/routes/not-found-page";

// Authentication tests exercise protected dashboard routing, not chart rendering or analytics I/O.
// The analytics feature has focused component and browser integration coverage.
vi.mock("@/features/dashboard/analytics-section", () => ({ AnalyticsSection: () => null }));

const futureExpiry = () => new Date(Date.now() + 60_000).toISOString();
const testPassword = () => `test-${crypto.getRandomValues(new Uint32Array(3)).join("-")}`;

function jsonResponse(body: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

function account(email: string, role = "CUSTOMER") {
  return { id: "1cf487b2-3c17-42e4-8b6b-b390b3dc512f", email, role, customer_id: null };
}

function responseForAuth(
  options: {
    role?: string;
    loginStatus?: number;
    meStatus?: number;
    logoutStatus?: number;
    expiry?: string;
  } = {},
) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (url.pathname === "/api/v1/auth/login") {
      if (options.loginStatus)
        return jsonResponse({ detail: "Invalid email or password." }, options.loginStatus);
      const credentials = JSON.parse(String(init?.body ?? "{}")) as { email?: string };
      return jsonResponse({
        access_token: `token:${credentials.email ?? "account"}`,
        token_type: "bearer",
        expires_at: options.expiry ?? futureExpiry(),
      });
    }
    if (url.pathname === "/api/v1/auth/me") {
      if (options.meStatus)
        return jsonResponse({ detail: "Profile unavailable." }, options.meStatus);
      const token = new Headers(init?.headers).get("Authorization")?.replace("Bearer token:", "");
      return jsonResponse(account(token ?? "river@example.com", options.role));
    }
    if (url.pathname === "/api/v1/auth/logout") {
      return options.logoutStatus
        ? jsonResponse({ detail: "Logout unavailable." }, options.logoutStatus)
        : new Response(null, { status: 204 });
    }
    if (url.pathname === "/health")
      return jsonResponse({ status: "healthy", application: "test", version: "1" });
    if (url.pathname === "/health/ready")
      return jsonResponse({ status: "ready", database: "connected" });
    if (url.pathname === "/api/v1/dashboard/summary")
      return jsonResponse({
        executions: 0,
        pending_approvals: 0,
        orders: 0,
        payments: 0,
        refunds: 0,
      });
    if (url.pathname === "/api/v1/runtime")
      return jsonResponse({
        application_version: "test",
        execution_mode: "DEMO",
        agent_execution_status: "available",
        reasoning_provider: "demo",
        reasoning_model: "test",
        reasoning_configuration: "configured",
        reasoning_connectivity: "not_applicable",
        embedding_provider: "fake",
        embedding_model: "fake",
        embedding_dimension: 384,
        embedding_configuration: "configured",
        embedding_connectivity: "not_applicable",
        policy_index_status: "missing",
        policy_index_ready: false,
        live_ai: false,
      });
    if (url.pathname === "/api/v1/policy/readiness")
      return jsonResponse({
        status: "unavailable",
        retrieval_mode: "demo",
        index_status: "missing",
        index_ready: false,
        embedding_provider: "fake",
        embedding_model: "fake",
        embedding_dimension: 384,
        embedding_configuration: "configured",
        embedding_connectivity: "not_applicable",
      });
    return jsonResponse({ detail: "Not found." }, 404);
  };
}

function CacheSeed() {
  const queryClient = useQueryClient();
  const { state } = useAuth();
  useEffect(() => {
    if (state.status === "authenticated") {
      queryClient.setQueryData(queryKeys.authenticated(state.sessionId, "orders"), {
        account: state.account.email,
      });
    }
  }, [queryClient, state]);
  return null;
}

function AuthTestControls() {
  const { logout } = useAuth();
  return (
    <div>
      <button onClick={() => void logout()}>Reset test session</button>
      <Link to="/approvals">Approval route</Link>
      <button
        onClick={() => {
          void apiRequest("/api/v1/test/first").catch(() => undefined);
          void apiRequest("/api/v1/test/second").catch(() => undefined);
        }}
      >
        Run concurrent unauthorized requests
      </button>
    </div>
  );
}

function AuthTestRoutes() {
  const { state } = useAuth();
  return (
    <>
      <output aria-label="Authentication status">{state.status}</output>
      <CacheSeed />
      <AuthTestControls />
      {state.status === "authenticated" && <AccountMenu account={state.account} />}
      <Routes>
        <Route
          path="/login"
          element={
            <PublicOnlyRoute>
              <LoginPage />
            </PublicOnlyRoute>
          }
        />
        <Route element={<RequireAuth />}>
          <Route path="/" element={<HomePage />} />
          <Route element={<RequireRole roles={["ADMIN"]} />}>
            <Route path="/admin" element={<h1>Admin-only area</h1>} />
          </Route>
          <Route element={<RequireRole roles={["APPROVER", "ADMIN"]} />}>
            <Route path="/approvals" element={<h1>Approval workspace</h1>} />
          </Route>
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </>
  );
}

function renderRoutes(entry = "/login") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <MemoryRouter initialEntries={[entry]}>
            <AuthTestRoutes />
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return { ...view, queryClient };
}

function setCredentials(email: string) {
  // Keystroke behavior is covered separately; lifecycle tests only need valid form state.
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: email } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: testPassword() } });
}

describe("authentication lifecycle and protected routing", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(responseForAuth()));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("authenticates using the server profile and keeps the bearer only in memory", async () => {
    const user = userEvent.setup();
    renderRoutes();
    await user.type(screen.getByLabelText("Email address"), " River.Example@Acme.com ");
    const password = ` ${testPassword()} `;
    await user.type(screen.getByLabelText("Password"), password);
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("heading", { name: "My Overview" })).toBeVisible();
    expect(screen.getByText("river.example@acme.com")).toBeVisible();
    expect(screen.getByText("Customer", { exact: true })).toBeVisible();
    const fetchMock = vi.mocked(fetch);
    const loginRequest = fetchMock.mock.calls.find(([input]) =>
      String(input).includes("/auth/login"),
    );
    expect(JSON.parse(String(loginRequest?.[1]?.body))).toEqual({
      email: "river.example@acme.com",
      password,
    });
    const meRequest = fetchMock.mock.calls.find(([input]) => String(input).includes("/auth/me"));
    expect(new Headers(meRequest?.[1]?.headers).get("Authorization")).toBe(
      "Bearer token:river.example@acme.com",
    );
    expect(getMemoryAccessToken()).toBe("token:river.example@acme.com");
  });

  it("does not globally expire a session for invalid login credentials", async () => {
    vi.stubGlobal("fetch", vi.fn(responseForAuth({ loginStatus: 401 })));
    const user = userEvent.setup();
    renderRoutes();
    await user.type(screen.getByLabelText("Email address"), "river@example.com");
    await user.type(screen.getByLabelText("Password"), testPassword());
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("email or password is incorrect");
    expect(screen.getByLabelText("Authentication status")).toHaveTextContent(
      "authentication-error",
    );
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    expect(getMemoryAccessToken()).toBeNull();
  });

  it("rejects a malformed login response before using its token", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = new URL(String(input));
      return Promise.resolve(
        url.pathname === "/api/v1/auth/login"
          ? jsonResponse({
              access_token: 42,
              token_type: "bearer",
              expires_at: futureExpiry(),
            })
          : jsonResponse({ detail: "Not found." }, 404),
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderRoutes();
    await user.type(screen.getByLabelText("Email address"), "river@example.com");
    await user.type(screen.getByLabelText("Password"), testPassword());
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("invalid sign-in response");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getMemoryAccessToken()).toBeNull();
  });

  it("validates required fields and exposes an accessible password visibility toggle", async () => {
    const user = userEvent.setup();
    renderRoutes();
    const email = screen.getByLabelText("Email address");
    const password = screen.getByLabelText("Password");
    expect(email).toHaveAttribute("type", "email");
    expect(email).toBeRequired();
    expect(password).toBeRequired();
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(fetch).not.toHaveBeenCalled();

    await user.type(password, testPassword());
    await user.click(screen.getByRole("button", { name: "Show password" }));
    expect(password).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: "Hide password" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("shows a pending state and avoids duplicate login submissions", async () => {
    let resolveLogin: ((response: Response) => void) | undefined;
    const authFetch = responseForAuth();
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/v1/auth/login") {
        return new Promise<Response>((resolve) => {
          resolveLogin = resolve;
        });
      }
      return authFetch(input, init);
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderRoutes();
    await user.type(screen.getByLabelText("Email address"), "river@example.com");
    await user.type(screen.getByLabelText("Password"), testPassword());
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    const pendingButton = screen.getByRole("button", { name: "Signing in…" });
    expect(pendingButton).toBeDisabled();
    fireEvent.submit(pendingButton.closest("form") as HTMLFormElement);
    expect(
      fetchMock.mock.calls.filter(([input]) => String(input).includes("/auth/login")),
    ).toHaveLength(1);

    resolveLogin?.(
      jsonResponse({
        access_token: "token:river@example.com",
        token_type: "bearer",
        expires_at: futureExpiry(),
      }),
    );
    expect(await screen.findByRole("heading", { name: "My Overview" })).toBeVisible();
  });

  it("clears a token when retrieving the trusted account profile fails", async () => {
    vi.stubGlobal("fetch", vi.fn(responseForAuth({ meStatus: 503 })));
    const user = userEvent.setup();
    renderRoutes();
    await user.type(screen.getByLabelText("Email address"), "river@example.com");
    await user.type(screen.getByLabelText("Password"), testPassword());
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Profile unavailable.");
    expect(screen.getByLabelText("Authentication status")).toHaveTextContent(
      "authentication-error",
    );
    expect(getMemoryAccessToken()).toBeNull();
  });

  it("does not restore authentication from a delayed profile response after logout", async () => {
    let resolveProfile: ((response: Response) => void) | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = new URL(String(input));
        if (url.pathname === "/api/v1/auth/login") {
          return Promise.resolve(
            jsonResponse({
              access_token: "late-token",
              token_type: "bearer",
              expires_at: futureExpiry(),
            }),
          );
        }
        if (url.pathname === "/api/v1/auth/me") {
          return new Promise<Response>((resolve) => {
            resolveProfile = resolve;
          });
        }
        if (url.pathname === "/api/v1/auth/logout")
          return Promise.resolve(new Response(null, { status: 204 }));
        return Promise.resolve(jsonResponse({}, 404));
      }),
    );
    const user = userEvent.setup();
    renderRoutes();
    await user.type(screen.getByLabelText("Email address"), "river@example.com");
    await user.type(screen.getByLabelText("Password"), testPassword());
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(getMemoryAccessToken()).toBe("late-token"));
    await user.click(screen.getByRole("button", { name: "Reset test session" }));
    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeVisible();

    resolveProfile?.(jsonResponse(account("river@example.com")));
    await waitFor(() =>
      expect(screen.getByLabelText("Authentication status")).toHaveTextContent("unauthenticated"),
    );
    expect(screen.queryByRole("heading", { name: "My Overview" })).not.toBeInTheDocument();
    expect(getMemoryAccessToken()).toBeNull();
  });

  it("expires once when concurrent authenticated requests return 401", async () => {
    const originalFetch = responseForAuth();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.startsWith("/api/v1/test/"))
        return jsonResponse({ detail: "Expired." }, 401);
      return originalFetch(input, init);
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderRoutes();
    await user.type(screen.getByLabelText("Email address"), "river@example.com");
    await user.type(screen.getByLabelText("Password"), testPassword());
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByRole("heading", { name: "My Overview" });

    await user.click(screen.getByRole("button", { name: "Run concurrent unauthorized requests" }));
    expect(
      await screen.findByText("Your session expired. Sign in again to continue."),
    ).toBeVisible();
    expect(
      fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/v1/test/")).length,
    ).toBe(2);
    expect(getMemoryAccessToken()).toBeNull();
  });

  it("rejects an expired-on-arrival token and requires a fresh login", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(responseForAuth({ expiry: new Date(Date.now() - 1_000).toISOString() })),
    );
    const user = userEvent.setup();
    renderRoutes();
    await user.type(screen.getByLabelText("Email address"), "river@example.com");
    await user.type(screen.getByLabelText("Password"), testPassword());
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(
      await screen.findByText("Your session expired. Sign in again to continue."),
    ).toBeVisible();
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    expect(getMemoryAccessToken()).toBeNull();
  });

  it("expires by the server timestamp even when the browser timer fires late", async () => {
    vi.useFakeTimers();
    const initialTime = new Date("2026-12-11T00:00:00.000Z");
    vi.setSystemTime(initialTime);
    vi.stubGlobal(
      "fetch",
      vi.fn(responseForAuth({ expiry: new Date(initialTime.getTime() + 1_000).toISOString() })),
    );
    renderRoutes();
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "river@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: testPassword() } });
    await act(async () => {
      fireEvent.submit(
        screen.getByRole("button", { name: "Sign in" }).closest("form") as HTMLFormElement,
      );
      for (let index = 0; index < 12; index += 1) await Promise.resolve();
    });
    expect(screen.getByRole("heading", { name: "My Overview" })).toBeVisible();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(screen.getByText("Your session expired. Sign in again to continue.")).toBeVisible();
    expect(getMemoryAccessToken()).toBeNull();
  });

  it("falls back to the role dashboard when a deep link is not authorized", async () => {
    const user = userEvent.setup();
    renderRoutes("/approvals");
    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeVisible();
    await user.type(screen.getByLabelText("Email address"), "customer@example.com");
    await user.type(screen.getByLabelText("Password"), testPassword());
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("heading", { name: "My Overview" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Approval workspace" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Approval route" }));
    expect(await screen.findByRole("heading", { name: "Access denied" })).toBeVisible();
  });

  it("preserves an authorized approver deep link", async () => {
    vi.stubGlobal("fetch", vi.fn(responseForAuth({ role: "APPROVER" })));
    const user = userEvent.setup();
    renderRoutes("/approvals");
    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeVisible();
    setCredentials("reviewer@example.com");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Approval workspace" })).toBeVisible();
  });

  it("does not carry the previous account's route into the next login", async () => {
    const user = userEvent.setup();
    renderRoutes();
    setCredentials("river@example.com");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByRole("heading", { name: "My Overview" });
    await user.click(screen.getByRole("link", { name: "Approval route" }));
    await screen.findByRole("heading", { name: "Access denied" });
    await user.click(screen.getByRole("button", { name: "Account menu" }));
    await user.click(screen.getByRole("menuitem", { name: "Sign out" }));
    await screen.findByRole("heading", { name: "Welcome back" });
    vi.stubGlobal("fetch", vi.fn(responseForAuth({ role: "APPROVER" })));
    setCredentials("reviewer@example.com");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Approval Overview" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Access denied" })).not.toBeInTheDocument();
  });

  it("keeps account caches isolated across logout and a second account login", async () => {
    const user = userEvent.setup();
    const view = renderRoutes();
    setCredentials("river@example.com");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByRole("heading", { name: "My Overview" });
    await waitFor(() =>
      expect(
        view.queryClient
          .getQueryCache()
          .getAll()
          .some((query) => query.queryKey.includes("orders")),
      ).toBe(true),
    );
    expect(
      view.queryClient.getQueryCache().find({
        queryKey: queryKeys.authenticated(
          view.queryClient
            .getQueryCache()
            .getAll()
            .find((query) => query.queryKey.includes("orders"))?.queryKey[1] as string,
          "orders",
        ),
      })?.state.data,
    ).toEqual({
      account: "river@example.com",
    });

    await user.click(screen.getByRole("button", { name: "Account menu" }));
    await user.click(screen.getByRole("menuitem", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeVisible();
    await waitFor(() => expect(view.queryClient.getQueryCache().getAll()).toHaveLength(0));

    setCredentials("avery@example.com");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("avery@example.com")).toBeVisible();
    expect(screen.queryByText("river@example.com")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(
        view.queryClient
          .getQueryCache()
          .getAll()
          .some((query) => query.queryKey.includes("orders")),
      ).toBe(true),
    );
    expect(
      view.queryClient.getQueryCache().find({
        queryKey: queryKeys.authenticated(
          view.queryClient
            .getQueryCache()
            .getAll()
            .find((query) => query.queryKey.includes("orders"))?.queryKey[1] as string,
          "orders",
        ),
      })?.state.data,
    ).toEqual({
      account: "avery@example.com",
    });
  });

  it("clears the browser session even when backend token revocation fails", async () => {
    vi.stubGlobal("fetch", vi.fn(responseForAuth({ logoutStatus: 503 })));
    const user = userEvent.setup();
    renderRoutes();
    setCredentials("river@example.com");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByRole("heading", { name: "My Overview" });
    await user.click(screen.getByRole("button", { name: "Account menu" }));
    await user.click(screen.getByRole("menuitem", { name: "Sign out" }));

    expect(await screen.findByText(/could not confirm token revocation/)).toBeVisible();
    expect(getMemoryAccessToken()).toBeNull();
  });

  it("preserves the existing not-found route for unknown paths", async () => {
    renderRoutes("/unknown-area");
    expect(
      await screen.findByRole("heading", { name: "This page is not available" }),
    ).toBeVisible();
  });
});
