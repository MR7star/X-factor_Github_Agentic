import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedRole } from "@/api/auth";
import { App } from "@/app/app";
import { AppProviders } from "@/app/providers";
import { appRoutes } from "@/app/routes";
import { navigationFor, plannedFeaturesFor, protectedFeatureRoutes } from "./navigation";

// Keep shell/navigation tests independent from analytics chart rendering and requests.
vi.mock("@/features/dashboard/analytics-section", () => ({ AnalyticsSection: () => null }));

const email = "shell@example.invalid";

function renderWorkspace(route = "/", role: AuthenticatedRole = "CUSTOMER", accountEmail = email) {
  const router = createMemoryRouter(appRoutes, { initialEntries: [route] });
  const fetchMock = vi.fn(async (input: string) => {
    switch (new URL(input).pathname) {
      case "/api/v1/auth/login":
        return Response.json({
          access_token: crypto.randomUUID(),
          token_type: "bearer",
          expires_at: new Date(Date.now() + 60_000).toISOString(),
        });
      case "/api/v1/auth/me":
        return Response.json({
          id: crypto.randomUUID(),
          email: accountEmail,
          role,
          customer_id: null,
        });
      case "/api/v1/auth/logout":
        return new Response(null, { status: 204 });
      case "/api/v1/dashboard/summary":
        return Response.json({
          executions: 0,
          pending_approvals: 0,
          orders: 0,
          payments: 0,
          refunds: 0,
        });
      case "/api/v1/runtime":
        return Response.json({
          execution_mode: "DEMO",
          reasoning_provider: "demo",
          reasoning_model: "test",
          reasoning_configuration: "configured",
          reasoning_connectivity: "not_applicable",
          embedding_provider: "fake",
          embedding_model: "fake",
          embedding_dimension: 384,
          embedding_configuration: "configured",
          embedding_connectivity: "not_applicable",
          agent_execution_status: "available",
          policy_index_ready: false,
          policy_index_status: "missing",
          live_ai: false,
          application_version: "test",
        });
      case "/api/v1/policy/readiness":
        return Response.json({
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
      case "/health":
        return Response.json({ status: "healthy", application: "test", version: "1" });
      case "/health/ready":
        return Response.json({ status: "ready", database: "connected" });
      default:
        throw new Error("Unexpected workspace API request");
    }
  });
  vi.stubGlobal("fetch", fetchMock);
  const view = render(
    <AppProviders>
      <App router={router} />
    </AppProviders>,
  );
  return { ...view, router, fetchMock, user: userEvent.setup() };
}

async function signIn(user: ReturnType<typeof userEvent.setup>, accountEmail = email) {
  await screen.findByRole("heading", { name: "Welcome back" }, { timeout: 5_000 });
  // Auth form typing and validation are exercised in auth-provider.test.tsx. Keep shell tests
  // focused on routing and layout instead of dispatching dozens of unrelated keystroke events.
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: accountEmail } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: crypto.randomUUID() } });
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await screen.findByRole("navigation", { name: "Application" }, { timeout: 5_000 });
}

describe("authenticated application shell", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it("protects a direct account URL and restores it with verified identity and nested breadcrumbs", async () => {
    const { user, router, fetchMock } = renderWorkspace("/account");
    await screen.findByRole("heading", { name: "Welcome back" }, { timeout: 5_000 });
    expect(screen.queryByRole("navigation", { name: "Application" })).not.toBeInTheDocument();
    await signIn(user);
    expect(router.state.location.pathname).toBe("/account");
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByRole("link", { name: "My Overview" })).toHaveAttribute("href", "/");
    expect(within(crumbs).getByText("Account details")).toHaveAttribute("aria-current", "page");
    expect(await within(screen.getByRole("main")).findByText(email)).toBeVisible();
    const sidebar = screen.getByRole("navigation", { name: "Application" });
    expect(within(sidebar).getByRole("link", { name: "My Account" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await user.click(within(crumbs).getByRole("link", { name: "My Overview" }));
    expect(await screen.findByRole("heading", { name: "My Overview" })).toBeVisible();
    expect(within(sidebar).getByRole("link", { name: "My Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("main")).toHaveFocus();
    expect(
      fetchMock.mock.calls.some(
        ([input]) => new URL(input).pathname === "/api/v1/dashboard/summary",
      ),
    ).toBe(true);
  });

  it("stores the layout preference and restores it after a fresh sign in", async () => {
    const first = renderWorkspace();
    await signIn(first.user);
    await first.user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(localStorage.getItem("xfactor-sidebar-collapsed")).toBe("true");
    first.unmount();
    first.router.dispose();
    const second = renderWorkspace();
    await signIn(second.user);
    await second.user.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(localStorage.getItem("xfactor-sidebar-collapsed")).toBe("false");
  });

  it.each(["CUSTOMER", "APPROVER", "ADMIN"] as const)(
    "shows the supported scoped dashboard metrics for %s",
    async (role) => {
      const { user } = renderWorkspace("/", role);
      await signIn(user);
      expect(
        await screen.findByRole("heading", {
          name:
            role === "CUSTOMER"
              ? "My Overview"
              : role === "APPROVER"
                ? "Approval Overview"
                : "Operations Overview",
        }),
      ).toBeVisible();
      expect(screen.getByRole("button", { name: "Refresh dashboard" })).toBeEnabled();
      expect(screen.getByRole("region", { name: "Your account" })).toBeVisible();
    },
  );

  it("excludes global resources and privileged actions from customer navigation metadata", () => {
    expect(navigationFor("CUSTOMER").map(({ id }) => id)).not.toEqual(
      expect.arrayContaining(["products"]),
    );
    for (const id of ["inventory", "approvals"]) {
      expect(navigationFor("CUSTOMER").some((entry) => entry.id === id)).toBe(false);
    }
  });

  it.each([
    ["CUSTOMER", "My Overview", "My Overview"],
    ["APPROVER", "Approval Overview", "Approval Overview"],
    ["ADMIN", "Operations Overview", "Operations Overview"],
  ] as const)(
    "uses verified role-specific navigation and landing copy for %s",
    async (role, nav, title) => {
      const { user } = renderWorkspace("/", role);
      await signIn(user);
      expect(await screen.findByRole("heading", { name: title })).toBeVisible();
      expect(screen.getByRole("navigation", { name: "Application" })).toHaveTextContent(nav);
      expect(screen.getByRole("button", { name: "Refresh dashboard" })).toBeVisible();
    },
  );

  it("defines distinct planned capability lists and protects unsupported direct routes", () => {
    expect(plannedFeaturesFor("CUSTOMER").map(({ id }) => id)).toEqual(
      expect.arrayContaining(["resolution", "verification", "policy"]),
    );
    expect(plannedFeaturesFor("APPROVER").map(({ id }) => id)).toEqual(
      expect.arrayContaining(["approval-queue", "scoped-executions", "audit"]),
    );
    expect(plannedFeaturesFor("ADMIN").map(({ id }) => id)).toEqual(
      expect.arrayContaining(["execution-monitor", "approval-management", "runtime"]),
    );
    expect(protectedFeatureRoutes().map(({ route }) => route)).toContain("/enterprise/customers");
    for (const role of ["CUSTOMER", "APPROVER", "ADMIN"] as const) {
      expect(
        navigationFor(role).find((entry) => entry.route === "/enterprise/orders")?.availability,
      ).toBe("available");
    }
    expect(protectedFeatureRoutes().map(({ route }) => route)).not.toContain("/enterprise/orders");
    for (const id of ["products", "inventory", "warehouses"]) {
      expect(navigationFor("ADMIN").find((entry) => entry.id === id)?.availability).toBe(
        "available",
      );
      expect(navigationFor("APPROVER").some((entry) => entry.id === id)).toBe(false);
      expect(navigationFor("CUSTOMER").some((entry) => entry.id === id)).toBe(false);
    }
  });

  it("denies a direct customer-mutation route for an administrator without requesting business APIs", async () => {
    const { user, router, fetchMock } = renderWorkspace("/resolution", "ADMIN");
    await signIn(user);
    expect(router.state.location.pathname).toBe("/");
    fetchMock.mockClear();
    await router.navigate("/resolution");
    expect(await screen.findByRole("heading", { name: "Access denied" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/resolution");
    expect(
      fetchMock.mock.calls
        .map(([input]) => new URL(input).pathname)
        .filter((path) => path.startsWith("/api/") && !path.startsWith("/api/v1/auth/")),
    ).toEqual([]);
  });

  it("denies an administrator-only route for an approver without requesting business APIs", async () => {
    const { user, router, fetchMock } = renderWorkspace("/runtime", "APPROVER");
    await signIn(user);
    expect(router.state.location.pathname).toBe("/");
    fetchMock.mockClear();
    await router.navigate("/runtime");
    expect(await screen.findByRole("heading", { name: "Access denied" })).toBeVisible();
    expect(
      fetchMock.mock.calls
        .map(([input]) => new URL(input).pathname)
        .filter((path) => path.startsWith("/api/") && !path.startsWith("/api/v1/auth/")),
    ).toEqual([]);
  });

  it("keeps long email identifiers readable and contained in the workspace", async () => {
    const longEmail = `${"very-long-enterprise-account.".repeat(3)}operator@example.invalid`;
    const { user } = renderWorkspace("/", "CUSTOMER", longEmail);
    await screen.findByRole("heading", { name: "Welcome back" });
    await user.click(screen.getByLabelText("Email address"));
    await user.paste(longEmail);
    await user.type(screen.getByLabelText("Password"), crypto.randomUUID());
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByRole("navigation", { name: "Application" });
    expect(await screen.findByRole("region", { name: "Your account" })).toHaveTextContent(
      longEmail,
    );
    const accountLink = screen.getByRole("link", {
      name: `Signed in as ${longEmail}, Customer. View account details`,
    });
    expect(accountLink).toBeVisible();
    expect(accountLink.querySelector(".truncate")).toBeInTheDocument();
  });

  it.each([
    ["APPROVER", "Assigned Customers", "There is no endpoint for listing assigned customers."],
    ["ADMIN", "Customers", "No customer listing or search endpoint is available."],
  ] as const)(
    "renders the role-specific unavailable customer route for %s",
    async (role, title, copy) => {
      const { user, router, fetchMock } = renderWorkspace("/enterprise/customers", role);
      await signIn(user);
      expect(router.state.location.pathname).toBe("/");
      fetchMock.mockClear();
      await router.navigate("/enterprise/customers");
      expect(await screen.findByRole("heading", { name: title })).toBeVisible();
      expect(screen.getByText(copy)).toBeVisible();
      expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent(title);
      expect(
        fetchMock.mock.calls
          .map(([input]) => new URL(input).pathname)
          .filter((path) => path.startsWith("/api/") && !path.startsWith("/api/v1/auth/")),
      ).toEqual([]);
    },
  );

  it("operates the account menu with the keyboard and signs out", async () => {
    const { user } = renderWorkspace();
    await signIn(user);
    const trigger = screen.getByRole("button", { name: "Account menu" });
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    const menu = screen.getByRole("menu");
    expect(within(menu).getByText(email)).toBeVisible();
    expect(within(menu).getByText("Customer")).toBeVisible();
    await user.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
    await user.keyboard("{Enter}");
    await user.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "Application" })).not.toBeInTheDocument();
  });

  it("opens the mobile navigation dialog and restores focus when dismissed", async () => {
    const { user } = renderWorkspace();
    await signIn(user);
    const trigger = screen.getByRole("button", { name: "Open navigation" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Workspace navigation" });
    expect(within(dialog).getByRole("navigation", { name: "Application" })).toBeVisible();
    await user.keyboard("{Escape}");
    expect(dialog).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
