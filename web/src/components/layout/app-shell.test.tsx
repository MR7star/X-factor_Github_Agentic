import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedRole } from "@/api/auth";
import { App } from "@/app/app";
import { AppProviders } from "@/app/providers";
import { appRoutes } from "@/app/routes";
import { navigationFor, plannedFeaturesFor, protectedFeatureRoutes } from "./navigation";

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
  await screen.findByRole("heading", { name: "Welcome back" });
  await user.type(screen.getByLabelText("Email address"), accountEmail);
  await user.type(screen.getByLabelText("Password"), crypto.randomUUID());
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await screen.findByRole("navigation", { name: "Application" });
}

describe("authenticated application shell", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it("protects a direct account URL and restores it with verified identity and nested breadcrumbs", async () => {
    const { user, router, fetchMock } = renderWorkspace("/account");
    await screen.findByRole("heading", { name: "Welcome back" });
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
    expect(await screen.findByRole("heading", { name: "My workspace" })).toBeVisible();
    expect(within(sidebar).getByRole("link", { name: "My Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("main")).toHaveFocus();
    expect(fetchMock).toHaveBeenCalledTimes(2);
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

  it.each([
    ["CUSTOMER", "New Resolution", "Approval Queue"],
    ["APPROVER", "Approval Queue", "New Resolution"],
  ] as const)(
    "shows only appropriate, noninteractive planned features for %s",
    async (role, visible, hidden) => {
      const { user } = renderWorkspace("/", role);
      await signIn(user);
      const planned = await screen.findByRole("region", { name: "Upcoming capabilities" });
      expect(within(planned).getByRole("heading", { name: visible })).toBeVisible();
      expect(within(planned).queryByText(hidden)).not.toBeInTheDocument();
      expect(within(planned).queryByRole("link")).not.toBeInTheDocument();
      expect(within(planned).getAllByText("Planned").length).toBeGreaterThan(0);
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
    ["CUSTOMER", "My Overview", "My workspace"],
    ["APPROVER", "Approval Overview", "Approval workspace"],
    ["ADMIN", "Operations Overview", "Operations workspace"],
  ] as const)(
    "uses verified role-specific navigation and landing copy for %s",
    async (role, nav, title) => {
      const { user } = renderWorkspace("/", role);
      await signIn(user);
      expect(await screen.findByRole("heading", { name: title })).toBeVisible();
      expect(screen.getByRole("navigation", { name: "Application" })).toHaveTextContent(nav);
      expect(screen.getByRole("region", { name: "Upcoming capabilities" })).toBeVisible();
    },
  );

  it("defines distinct planned capability lists and protects unsupported direct routes", () => {
    expect(plannedFeaturesFor("CUSTOMER").map(({ id }) => id)).toEqual(
      expect.arrayContaining(["resolution", "orders", "policy"]),
    );
    expect(plannedFeaturesFor("APPROVER").map(({ id }) => id)).toEqual(
      expect.arrayContaining(["approval-queue", "scoped-orders", "audit"]),
    );
    expect(plannedFeaturesFor("ADMIN").map(({ id }) => id)).toEqual(
      expect.arrayContaining(["execution-monitor", "products", "inventory", "runtime"]),
    );
    expect(protectedFeatureRoutes().map(({ route }) => route)).toContain("/enterprise/customers");
  });

  it("denies a direct customer-mutation route for an administrator without requesting business APIs", async () => {
    const { user, router, fetchMock } = renderWorkspace("/resolution", "ADMIN");
    await signIn(user);
    expect(await screen.findByRole("heading", { name: "Access denied" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/resolution");
    expect(fetchMock.mock.calls.map(([input]) => new URL(input).pathname)).toEqual([
      "/api/v1/auth/login",
      "/api/v1/auth/me",
    ]);
  });

  it("denies an administrator-only route for an approver without requesting business APIs", async () => {
    const { user, fetchMock } = renderWorkspace("/runtime", "APPROVER");
    await signIn(user);
    expect(await screen.findByRole("heading", { name: "Access denied" })).toBeVisible();
    expect(fetchMock.mock.calls.map(([input]) => new URL(input).pathname)).toEqual([
      "/api/v1/auth/login",
      "/api/v1/auth/me",
    ]);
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
      const { user, fetchMock } = renderWorkspace("/enterprise/customers", role);
      await signIn(user);
      expect(await screen.findByRole("heading", { name: title })).toBeVisible();
      expect(screen.getByText(copy)).toBeVisible();
      expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent(title);
      expect(fetchMock.mock.calls.map(([input]) => new URL(input).pathname)).toEqual([
        "/api/v1/auth/login",
        "/api/v1/auth/me",
      ]);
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
