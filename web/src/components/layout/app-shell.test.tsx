import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedRole } from "@/api/auth";
import { App } from "@/app/app";
import { AppProviders } from "@/app/providers";
import { appRoutes } from "@/app/routes";
import { navigationFor } from "./navigation";

const email = "shell@example.invalid";

function renderWorkspace(route = "/", role: AuthenticatedRole = "CUSTOMER") {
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
        return Response.json({ id: crypto.randomUUID(), email, role, customer_id: null });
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

async function signIn(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Email address"), email);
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
    expect(within(crumbs).getByRole("link", { name: "Overview" })).toHaveAttribute("href", "/");
    expect(within(crumbs).getByText("Account details")).toHaveAttribute("aria-current", "page");
    expect(await within(screen.getByRole("main")).findByText(email)).toBeVisible();
    const sidebar = screen.getByRole("navigation", { name: "Application" });
    expect(within(sidebar).getByRole("link", { name: "Account details" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await user.click(within(crumbs).getByRole("link", { name: "Overview" }));
    expect(await screen.findByRole("heading", { name: "Overview" })).toBeVisible();
    expect(within(sidebar).getByRole("link", { name: "Overview" })).toHaveAttribute(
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
    ["CUSTOMER", "Resolution Workspace", "Approval Center"],
    ["APPROVER", "Approval Center", "Resolution Workspace"],
  ] as const)(
    "shows only appropriate, noninteractive planned features for %s",
    async (role, visible, hidden) => {
      const { user } = renderWorkspace("/", role);
      await signIn(user);
      const planned = await screen.findByRole("region", { name: "Planned tools" });
      expect(within(planned).getByRole("heading", { name: visible })).toBeVisible();
      expect(within(planned).queryByText(hidden)).not.toBeInTheDocument();
      expect(within(planned).queryByRole("link")).not.toBeInTheDocument();
      expect(within(planned).getAllByText("Planned")).toHaveLength(3);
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
