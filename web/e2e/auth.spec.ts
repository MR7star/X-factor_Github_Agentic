import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import type { DashboardAnalyticsResponse } from "../src/api/generated";
import { expect, navigateInSession, test } from "./fixtures";

type Role = "CUSTOMER" | "APPROVER" | "ADMIN";
type MockOptions = {
  loginStatus?: number;
  roleForEmail?: (email: string) => Role;
  logoutStatus?: number;
};

function emptyAnalytics(): DashboardAnalyticsResponse {
  const now = new Date();
  const firstDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  firstDay.setUTCDate(firstDay.getUTCDate() - 29);
  const statuses = [
    "RUNNING",
    "PAUSED_FOR_APPROVAL",
    "COMPLETED",
    "FAILED",
    "NEEDS_CLARIFICATION",
    "REQUIRES_APPROVAL",
    "UNRESOLVED",
    "LIMIT_REACHED",
    "ESCALATED",
    "CANCELLED",
  ] as const;
  return {
    range_days: 30,
    start_at: firstDay.toISOString(),
    end_at: now.toISOString(),
    timezone: "UTC",
    total_executions: 0,
    status_distribution: statuses.map((status) => ({ status, count: 0 })),
    activity: Array.from({ length: 30 }, (_, index) => {
      const day = new Date(firstDay);
      day.setUTCDate(day.getUTCDate() + index);
      return { date: day.toISOString().slice(0, 10), created_count: 0 };
    }),
    recent_executions: [],
    verification_attempts: 0,
    verification_outcomes: ["VERIFIED", "FAILED", "INCONCLUSIVE", "NOT_APPLICABLE"].map(
      (status) => ({ status, count: 0 }),
    ),
  };
}

async function mockAuthApi(page: Page, options: MockOptions = {}) {
  const observations = {
    email: "",
    password: "",
    profileAuthorization: "",
    profileCalls: 0,
    logoutCalls: 0,
  };
  await page.route("**/api/v1/auth/login", async (route) => {
    const request = route.request();
    const body = request.postDataJSON() as { email?: string; password?: string };
    observations.email = body.email ?? "";
    observations.password = body.password ?? "";
    if (options.loginStatus) {
      await route.fulfill({
        status: options.loginStatus,
        contentType: "application/json",
        body: JSON.stringify({
          detail:
            options.loginStatus === 429 ? "Too many login attempts." : "Invalid email or password.",
        }),
        headers: options.loginStatus === 429 ? { "Retry-After": "1" } : undefined,
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        access_token: `mock-token:${observations.email}`,
        token_type: "bearer",
        expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
      }),
    });
  });
  await page.route("**/api/v1/auth/me", async (route) => {
    observations.profileCalls += 1;
    observations.profileAuthorization = (await route.request().headerValue("authorization")) ?? "";
    const email = observations.profileAuthorization.replace("Bearer mock-token:", "");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: "1cf487b2-3c17-42e4-8b6b-b390b3dc512f",
        email,
        role: options.roleForEmail?.(email) ?? "CUSTOMER",
        customer_id: null,
      }),
    });
  });
  await page.route("**/api/v1/auth/logout", async (route) => {
    observations.logoutCalls += 1;
    await route.fulfill({ status: options.logoutStatus ?? 204 });
  });
  await page.route("**/api/v1/dashboard/summary", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        executions: 0,
        pending_approvals: 0,
        orders: 0,
        payments: 0,
        refunds: 0,
      }),
    }),
  );
  await page.route("**/api/v1/dashboard/analytics**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(emptyAnalytics()),
    }),
  );
  await page.route("**/api/v1/executions?*", (route) => {
    const { searchParams } = new URL(route.request().url());
    return route.fulfill({
      json: {
        items: [],
        total: 0,
        limit: Number(searchParams.get("limit")),
        offset: Number(searchParams.get("offset")),
      },
    });
  });
  await page.route("**/api/v1/resources/orders?*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/v1/approvals", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/v1/runtime", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        application_version: "test",
        execution_mode: "DEMO",
        agent_execution_status: "available",
        reasoning_provider: "demo",
        reasoning_model: "deterministic-demo-v1",
        reasoning_configuration: "configured",
        reasoning_connectivity: "not_applicable",
        embedding_provider: "fake",
        embedding_model: "fake-hash-v1",
        embedding_dimension: 384,
        embedding_configuration: "configured",
        embedding_connectivity: "not_applicable",
        policy_index_status: "missing",
        policy_index_ready: false,
        live_ai: false,
      }),
    }),
  );
  await page.route("**/api/v1/policy/readiness", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "unavailable",
        retrieval_mode: "demo",
        index_status: "missing",
        index_ready: false,
        embedding_provider: "fake",
        embedding_model: "fake-hash-v1",
        embedding_dimension: 384,
        embedding_configuration: "configured",
        embedding_connectivity: "not_applicable",
      }),
    }),
  );
  await page.route("**/health", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "healthy", application: "test", version: "1" }),
    }),
  );
  await page.route("**/health/ready", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "ready", database: "connected" }),
    }),
  );
  return observations;
}

function testPassword() {
  return `test-${randomUUID()}`;
}

async function signIn(page: Page, email: string, password = testPassword()) {
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("textbox", { name: "Password" }).fill(password);
  await page.getByRole("textbox", { name: "Password" }).press("Enter");
}

async function horizontalOverflowDiagnostic(page: Page): Promise<true | string> {
  return page.evaluate(() => {
    const client = document.documentElement.clientWidth;
    const scroll = document.documentElement.scrollWidth;
    if (scroll <= client + 1) return true;
    const overflowing = Array.from(document.querySelectorAll("body *"))
      .map((element) => {
        const bounds = element.getBoundingClientRect();
        return {
          tag: element.tagName,
          className: element.getAttribute("class") ?? "",
          label:
            element.getAttribute("aria-label") ?? element.textContent?.trim().slice(0, 60) ?? "",
          left: Math.round(bounds.left),
          right: Math.round(bounds.right),
          width: Math.round(bounds.width),
        };
      })
      .filter((element) => element.left < -1 || element.right > window.innerWidth + 1)
      .slice(0, 12);
    return JSON.stringify({ client, scroll, overflowing });
  });
}

test("authenticates with the API profile, supports keyboard login and signs out", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const observations = await mockAuthApi(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");

  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  const password = ` ${randomUUID()} `;
  await signIn(page, "River@example.invalid", password);

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "My Overview" })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Your account" }).getByText("river@example.invalid"),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Your account" }).getByText("Customer", { exact: true }),
  ).toBeVisible();
  expect(observations.email).toBe("river@example.invalid");
  expect(observations.password).toBe(password);
  expect(observations.profileAuthorization).toBe("Bearer mock-token:river@example.invalid");

  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(observations.logoutCalls).toBe(1);
  expect(errors).toEqual([]);
});

test("shows invalid login and respects the backend rate-limit window", async ({ page }) => {
  const invalid = await mockAuthApi(page, { loginStatus: 401 });
  await page.goto("/login");
  await signIn(page, "customer@example.invalid", testPassword());
  await expect(page.getByRole("alert")).toHaveText("The email or password is incorrect.");
  expect(invalid.profileCalls).toBe(0);

  await page.unrouteAll({ behavior: "wait" });
  await mockAuthApi(page, { loginStatus: 429 });
  await page.reload();
  await signIn(page, "customer@example.invalid", testPassword());
  await expect(page.getByRole("alert")).toContainText("Too many sign-in attempts");
  const retryButton = page.getByRole("button", { name: /Wait 1s|Wait 0s/ });
  await expect(retryButton).toBeDisabled();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled({ timeout: 4_000 });
});

test("browser refresh requires reauthentication and does not restore a memory token", async ({
  page,
}) => {
  const observations = await mockAuthApi(page);
  await page.goto("/");
  await signIn(page, "river@example.invalid");
  await expect(
    page.getByRole("region", { name: "Your account" }).getByText("river@example.invalid"),
  ).toBeVisible();
  expect(observations.profileCalls).toBe(1);

  await page.reload();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  expect(observations.profileCalls).toBe(1);
});

test("role routing denies customers and allows the backend-confirmed approver role", async ({
  page,
  context,
}) => {
  await mockAuthApi(page, {
    roleForEmail: (email) => (email.startsWith("approver") ? "APPROVER" : "CUSTOMER"),
  });
  await page.goto("/__auth-role-boundary");
  await signIn(page, "customer@example.invalid");
  await expect(page.getByRole("heading", { name: "My Overview" })).toBeVisible();
  await navigateInSession(page, "/__auth-role-boundary");
  await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();
  await expect(page.getByText(/does not have permission/)).toBeVisible();

  const approverPage = await context.newPage();
  await mockAuthApi(approverPage, {
    roleForEmail: (email) => (email.startsWith("approver") ? "APPROVER" : "CUSTOMER"),
  });
  await approverPage.goto("/__auth-role-boundary");
  await signIn(approverPage, "approver@example.invalid");
  await expect(approverPage.getByRole("heading", { name: "Approval Overview" })).toBeVisible();
  await navigateInSession(approverPage, "/__auth-role-boundary");
  await expect(approverPage.getByRole("heading", { name: "Approver role boundary" })).toBeVisible();
  await expect(approverPage.getByText(/grants no server permissions/)).toBeVisible();
});

test("switching accounts clears the previous account from the visible workspace", async ({
  page,
}) => {
  await mockAuthApi(page, {
    roleForEmail: (email) => (email.startsWith("reviewer") ? "APPROVER" : "CUSTOMER"),
  });
  await page.goto("/");
  await signIn(page, "river@example.invalid");
  await expect(
    page.getByRole("region", { name: "Your account" }).getByText("river@example.invalid"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();

  await signIn(page, "reviewer@example.invalid");
  await expect(
    page.getByRole("region", { name: "Your account" }).getByText("reviewer@example.invalid"),
  ).toBeVisible();
  await expect(page.getByText("river@example.invalid")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Approval Overview" })).toBeVisible();
  await expect(page.getByRole("link", { name: "My Overview" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Approval Overview" })).toBeVisible();
  const persistedValues = await page.evaluate(() =>
    JSON.stringify({ local: localStorage, session: sessionStorage }),
  );
  expect(persistedValues).not.toContain("mock-token");
  expect(persistedValues).not.toContain("river@example.invalid");
});

const acceptanceRoles = [
  { role: "CUSTOMER", label: "customer", heading: "My Overview" },
  { role: "APPROVER", label: "approver", heading: "Approval Overview" },
  { role: "ADMIN", label: "admin", heading: "Operations Overview" },
] as const;

for (const { role, label, heading } of acceptanceRoles) {
  test(`captures F3.2 ${label} themes and responsive navigation`, async ({ page }) => {
    const email = `${label}-shot@example.invalid`;
    await page.setViewportSize({ width: 1440, height: 1000 });
    await mockAuthApi(page, { roleForEmail: () => role });
    await page.goto("/");
    await signIn(page, email);
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    await expect(page.getByRole("region", { name: "Your account" }).getByText(email)).toBeVisible();
    for (const width of [375, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 1000 });
      const dimensions = await page.evaluate(() => ({
        client: document.documentElement.clientWidth,
        scroll: document.documentElement.scrollWidth,
      }));
      expect(dimensions.scroll, `${role} overflows at ${width}px`).toBeLessThanOrEqual(
        dimensions.client + 1,
      );
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.screenshot({
      path: `test-results/f3.2/${label}-dark.png`,
      animations: "disabled",
      fullPage: true,
    });
    const theme = page.getByRole("combobox", { name: "Color theme" });
    await theme.click();
    await page.getByRole("option", { name: "Light" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.screenshot({
      path: `test-results/f3.2/${label}-light.png`,
      animations: "disabled",
      fullPage: true,
    });
    await theme.click();
    await page.getByRole("option", { name: "Dark" }).click();
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole("button", { name: "Open navigation" }).click();
    await expect(page.getByRole("dialog", { name: "Workspace navigation" })).toBeVisible();
    await page.screenshot({
      path: `test-results/f3.2/mobile-${label}.png`,
      animations: "disabled",
    });
    await page.getByRole("button", { name: "Close panel" }).click();
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  });
}

test("captures F3.2 collapsed navigation, tablet navigation, and access denial", async ({
  page,
}) => {
  await mockAuthApi(page, { roleForEmail: () => "CUSTOMER" });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  await signIn(page, "customer-collapse@example.invalid");
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  await page.screenshot({
    path: "test-results/f3.2/collapsed-sidebar.png",
    animations: "disabled",
  });

  await page.setViewportSize({ width: 768, height: 1024 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(page.getByRole("dialog", { name: "Workspace navigation" })).toBeVisible();
  await page.screenshot({
    path: "test-results/f3.2/tablet-navigation.png",
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Close panel" }).click();
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/runtime");
  await signIn(page, "customer-denied@example.invalid");
  await expect(page.getByRole("heading", { name: "My Overview" })).toBeVisible();
  await navigateInSession(page, "/runtime");
  await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();
  await page.screenshot({ path: "test-results/f3.2/access-denied.png", animations: "disabled" });
});

test("command palette is authenticated, role-aware, searchable and keyboard accessible", async ({
  page,
}) => {
  const externalRequests: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith("http://127.0.0.1")) externalRequests.push(request.url());
  });
  await mockAuthApi(page, {
    roleForEmail: (email) =>
      email.startsWith("reviewer") ? "APPROVER" : email.startsWith("admin") ? "ADMIN" : "CUSTOMER",
  });
  await page.goto("/");
  await signIn(page, "customer-command@example.invalid");
  await expect(page.getByRole("heading", { name: "My Overview" })).toBeVisible();

  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Search actions and navigation" });
  await expect(dialog).toBeVisible();
  const search = page.getByRole("combobox", { name: "Search actions and navigation" });
  await expect(search).toBeFocused();
  const options = dialog.getByRole("listbox", { name: "Available commands" }).getByRole("option");
  await expect(options).toHaveCount(17);
  await expect(options.filter({ hasText: "Open My Execution History" })).toBeVisible();
  await expect(options.filter({ hasText: "Open New Resolution" })).toBeVisible();
  await expect(options.filter({ hasText: "Open My Orders" })).toBeVisible();
  await expect(options.filter({ hasText: "Open Customer Profile" })).toBeVisible();
  await expect(options.filter({ hasText: "Open My Overview" })).toBeVisible();
  await expect(options.filter({ hasText: "Open My Account" })).toBeVisible();
  await expect(options.filter({ hasText: "Open My Payments" })).toBeVisible();
  await expect(options.filter({ hasText: "Open My Refunds" })).toBeVisible();
  await expect(options.filter({ hasText: "Open Policy Intelligence" })).toBeVisible();
  await expect(options.filter({ hasText: "Open Verification Center" })).toBeVisible();
  await expect(options.filter({ hasText: "Open Audit Center" })).toBeVisible();
  await expect(options.filter({ hasText: "Open Settings" })).toBeVisible();
  await expect(options.filter({ hasText: "Open Help" })).toBeVisible();
  await expect(
    options.filter({ hasText: /Approval|Runtime|Scoped Payments|Scoped Refunds/ }),
  ).toHaveCount(0);

  await search.fill("RUNTIME INFORMATION");
  await expect(dialog.getByText("No matching commands")).toBeVisible();
  await search.fill("my acc");
  await expect(options).toHaveCount(1);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole("heading", { name: "Account details" })).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("main")).toBeFocused();

  const commandTrigger = page.getByRole("button", { name: "Search actions and navigation" });
  await commandTrigger.click();
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(commandTrigger).toBeFocused();

  await page.getByRole("combobox", { name: "Color theme" }).focus();
  await page.keyboard.press("Control+k");
  await expect(dialog).toBeHidden();
  await page.getByRole("main").focus();
  await page.keyboard.press("Control+k");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page, "reviewer-command@example.invalid");
  await expect(page.getByRole("navigation", { name: "Application" })).toBeVisible();
  await page
    .getByRole("navigation", { name: "Application" })
    .getByRole("link", { name: "Approval Overview" })
    .click();
  await expect(page.getByRole("heading", { name: "Approval Overview" })).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(dialog.getByRole("option", { name: /Approval Queue/ })).toHaveCount(0);
  await expect(dialog.getByRole("option", { name: /Open Scoped Orders/ })).toBeVisible();
  await expect(dialog.getByRole("option", { name: /Open Scoped Payments/ })).toBeVisible();
  await expect(dialog.getByRole("option", { name: /Open Scoped Refunds/ })).toBeVisible();
  await expect(dialog.getByRole("option", { name: /Open Scoped Execution History/ })).toBeVisible();
  await expect(dialog.getByRole("option", { name: /Open My Account/ })).toBeVisible();
  await expect(dialog.getByRole("option", { name: /Open Policy Intelligence/ })).toBeVisible();
  await expect(dialog.getByRole("option", { name: /Open Verification Center/ })).toBeVisible();
  await expect(dialog.getByRole("option", { name: /Open Audit Center/ })).toBeVisible();
  await expect(dialog.getByRole("option", { name: /Open Settings/ })).toBeVisible();
  await expect(dialog.getByRole("option", { name: /Open Help/ })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page, "admin-command@example.invalid");
  await expect(page.getByRole("navigation", { name: "Application" })).toBeVisible();
  await page
    .getByRole("navigation", { name: "Application" })
    .getByRole("link", { name: "Operations Overview" })
    .click();
  await expect(page.getByRole("heading", { name: "Operations Overview" })).toBeVisible();
  await page.keyboard.press("Meta+k");
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("option", { name: /Customer listing|Customer Profile/ }),
  ).toHaveCount(0);
  await expect(dialog.getByRole("option", { name: /Open Orders/ })).toBeVisible();
  await expect(dialog.getByRole("option", { name: /Open Payments/ })).toBeVisible();
  await expect(dialog.getByRole("option", { name: /Open Refunds/ })).toBeVisible();
  await expect(dialog.getByRole("option", { name: /Open Execution History/ })).toBeVisible();
  await expect(dialog.getByRole("option", { name: /Open Policy Intelligence/ })).toBeVisible();
  await expect(dialog.getByRole("option", { name: /Open Verification Center/ })).toBeVisible();
  await expect(dialog.getByRole("option", { name: /Open Audit Center/ })).toBeVisible();
  await expect(dialog.getByRole("option", { name: /Open Settings/ })).toBeVisible();
  await expect(dialog.getByRole("option", { name: /Open Help/ })).toBeVisible();
  for (const resource of ["Products", "Inventory", "Warehouses"]) {
    await expect(
      dialog.getByRole("option", { name: new RegExp("Open " + resource) }),
    ).toBeVisible();
  }
  await page.keyboard.press("Escape");
  expect(externalRequests).toEqual([]);
});

test("session notifications follow real clipboard feedback and clear on account switch", async ({
  page,
  context,
}) => {
  const browserErrors: string[] = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await mockAuthApi(page, {
    roleForEmail: (email) => (email.startsWith("reviewer") ? "APPROVER" : "CUSTOMER"),
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await signIn(page, "customer-notice@example.invalid");
  await expect(page.getByRole("button", { name: "Notifications, 0 unread" })).toBeVisible();
  await page
    .getByRole("navigation", { name: "Application" })
    .getByRole("link", { name: "My Account" })
    .click();
  await page.getByRole("button", { name: "Copy email address" }).click();
  await expect(page.locator('article[role="status"]')).toContainText("email address copied");
  await expect(page.getByRole("button", { name: "Notifications, 1 unread" })).toBeVisible();

  const notificationTrigger = page.getByRole("button", { name: "Notifications, 1 unread" });
  await notificationTrigger.click();
  const panel = page.getByRole("dialog", { name: "Notifications" });
  await expect(panel).toContainText("Current session only · 1 unread");
  await expect(panel).toContainText("email address copied");
  await panel.getByRole("button", { name: "Mark all notifications as read" }).click();
  await expect(panel).toContainText("Current session only · 0 unread");
  await panel.getByRole("button", { name: /Dismiss notification:/ }).click();
  await expect(panel.getByText("You’re all caught up")).toBeVisible();
  await panel.getByRole("button", { name: "Close panel" }).click();
  await expect(page.getByRole("button", { name: "Notifications, 0 unread" })).toBeFocused();

  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await signIn(page, "reviewer-notice@example.invalid");
  await expect(page.getByRole("heading", { name: "Approval Overview" })).toBeVisible();
  await page
    .getByRole("navigation", { name: "Application" })
    .getByRole("link", { name: "My Account" })
    .click();
  await expect(page.getByRole("heading", { name: "Account details" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Signed-in identity" })).toContainText("Approver");
  await expect(page.getByRole("button", { name: "Notifications, 0 unread" })).toBeVisible();
  await page.getByRole("button", { name: "Notifications, 0 unread" }).click();
  await expect(page.getByRole("dialog", { name: "Notifications" })).toContainText(
    "You’re all caught up",
  );
  expect(browserErrors).toEqual([]);
});

test("captures F3.3 interaction acceptance views and checks mobile overflow", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await mockAuthApi(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  await signIn(page, "customer-interaction@example.invalid");
  await expect(page.getByRole("heading", { name: "My Overview" })).toBeVisible();
  await page.screenshot({ path: "test-results/f3.3/desktop-header.png", animations: "disabled" });

  const trigger = page.getByRole("button", { name: "Search actions and navigation" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Search actions and navigation" });
  await expect(dialog).toBeVisible();
  await page.screenshot({ path: "test-results/f3.3/command-dark.png", animations: "disabled" });
  const search = page.getByRole("combobox", { name: "Search actions and navigation" });
  await search.fill("account");
  await page.screenshot({ path: "test-results/f3.3/command-results.png", animations: "disabled" });
  await search.fill("no-such-action");
  await page.screenshot({ path: "test-results/f3.3/command-empty.png", animations: "disabled" });
  await search.fill("light theme");
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await trigger.click();
  await page.screenshot({ path: "test-results/f3.3/command-light.png", animations: "disabled" });
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Notifications, 0 unread" }).click();
  const panel = page.getByRole("dialog", { name: "Notifications" });
  await expect(panel.getByText("You’re all caught up")).toBeVisible();
  await page.screenshot({
    path: "test-results/f3.3/notifications-empty.png",
    animations: "disabled",
  });
  await panel.getByRole("button", { name: "Close panel" }).click();
  await page
    .getByRole("navigation", { name: "Application" })
    .getByRole("link", { name: "My Account" })
    .click();
  await page.getByRole("button", { name: "Copy email address" }).click();
  await expect(page.locator('article[role="status"]')).toContainText("email address copied");
  await page.screenshot({ path: "test-results/f3.3/toast-feedback.png", animations: "disabled" });
  await page.getByRole("button", { name: "Notifications, 1 unread" }).click();
  await expect(page.getByRole("dialog", { name: "Notifications" })).toContainText(
    "email address copied",
  );
  await page.screenshot({
    path: "test-results/f3.3/notifications-history.png",
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Close panel" }).click();

  await page.setViewportSize({ width: 375, height: 812 });
  const mobileDimensions = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(mobileDimensions.scroll).toBeLessThanOrEqual(mobileDimensions.client + 1);
  await page.screenshot({ path: "test-results/f3.3/mobile-header.png", animations: "disabled" });
  await page.getByRole("button", { name: "Search actions and navigation" }).click();
  await page.screenshot({ path: "test-results/f3.3/command-mobile.png", animations: "disabled" });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Notifications, 1 unread/ }).click();
  await page.screenshot({
    path: "test-results/f3.3/notifications-mobile.png",
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Close panel" }).click();

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/__interaction-preview");
  await signIn(page, "customer-interaction@example.invalid");
  await expect(page.getByRole("heading", { name: "My Overview" })).toBeVisible();
  await navigateInSession(page, "/__interaction-preview");
  await expect(page.getByRole("heading", { name: "Confirmation dialog preview" })).toBeVisible();
  await page.getByRole("button", { name: "Preview destructive confirmation" }).click();
  await expect(page.getByRole("dialog", { name: "Confirm sample action?" })).toBeVisible();
  await page.screenshot({
    path: "test-results/f3.3/confirmation-dialog.png",
    animations: "disabled",
  });
});

test("login layout has no horizontal overflow at mobile and desktop widths in both themes", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email address").focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("textbox", { name: "Password" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Show password" })).toBeFocused();
  const showPasswordBounds = await page
    .getByRole("button", { name: "Show password" })
    .boundingBox();
  expect(showPasswordBounds?.height).toBeGreaterThanOrEqual(40);
  const signInBounds = await page.getByRole("button", { name: "Sign in" }).boundingBox();
  expect(signInBounds?.height).toBeGreaterThanOrEqual(44);

  for (const width of [375, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    const dimensions = await page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    expect(dimensions.scroll, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(
      dimensions.client + 1,
    );
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: "test-results/f2-login-dark.png", fullPage: true });
  await page.getByRole("combobox", { name: "Color theme" }).click();
  await page.getByRole("option", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.getByLabel("Email address")).toBeVisible();
  await page.screenshot({ path: "test-results/f2-login-light.png", fullPage: true });
  await page.getByRole("combobox", { name: "Color theme" }).click();
  await page.getByRole("option", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("authenticated landing is keyboard accessible and responsive in both themes", async ({
  page,
}) => {
  await mockAuthApi(page);
  await page.goto("/");
  await signIn(page, "admin@example.invalid");
  await expect(page.getByRole("heading", { name: "My Overview" })).toBeVisible();

  const themeControl = page.getByRole("combobox", { name: "Color theme" });
  const menu = page.getByRole("button", { name: "Account menu" });
  await themeControl.focus();
  await page.keyboard.press("Tab");
  await expect(menu).toBeFocused();
  const menuFocus = await menu.evaluate((element) => ({
    keyboardFocused: element.matches(":focus-visible"),
    ring: getComputedStyle(element).boxShadow,
  }));
  expect(menuFocus.keyboardFocused).toBe(true);
  expect(menuFocus.ring).not.toBe("none");
  const menuBounds = await menu.boundingBox();
  expect(menuBounds?.height).toBeGreaterThanOrEqual(40);

  await themeControl.click();
  await page.getByRole("option", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  for (const width of [375, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole("heading", { name: "My Overview" })).toBeVisible();
    await expect.poll(() => horizontalOverflowDiagnostic(page)).toBe(true);
  }
  await themeControl.click();
  await page.getByRole("option", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("reduced-motion preference shortens interface transitions", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/login");
  const duration = await page
    .getByRole("button", { name: "Sign in" })
    .evaluate((element) => Number.parseFloat(getComputedStyle(element).transitionDuration));
  expect(duration).toBeLessThanOrEqual(0.00001);
});

test("desktop shell retains layout across sessions and supports account navigation and keyboard menus", async ({
  page,
  baseURL,
}) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const unexpectedRequests: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.origin !== baseURL ||
      (url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/v1/auth/"))
    ) {
      unexpectedRequests.push(url.pathname);
    }
  });
  await mockAuthApi(page);
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Application" })).toHaveCount(0);
  await page.screenshot({ path: "test-results/f3.1/login-dark.png", animations: "disabled" });
  const theme = page.getByRole("combobox", { name: "Color theme" });
  await theme.click();
  await page.getByRole("option", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.screenshot({ path: "test-results/f3.1/login-light.png", animations: "disabled" });
  await theme.click();
  await page.getByRole("option", { name: "Dark" }).click();
  await signIn(page, "river@example.invalid");
  const sidebar = page.getByRole("navigation", { name: "Application" });
  const overview = sidebar.getByRole("link", { name: "My Overview" });
  await expect(overview).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "My Overview" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Approval Center" })).toHaveCount(0);
  await page.screenshot({
    path: "test-results/f3.1/desktop-dark-expanded.png",
    animations: "disabled",
  });
  await page.screenshot({
    path: "test-results/f3.1/customer-workspace.png",
    animations: "disabled",
  });
  await theme.click();
  await page.getByRole("option", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.screenshot({
    path: "test-results/f3.1/desktop-light-expanded.png",
    animations: "disabled",
  });

  const collapse = page.getByRole("button", { name: "Collapse sidebar" });
  const expand = page.getByRole("button", { name: "Expand sidebar" });
  await collapse.focus();
  await page.keyboard.press("Enter");
  await expect(expand).toBeFocused();
  await overview.focus();
  await expect(page.getByRole("tooltip", { name: "My Overview" })).toBeVisible();
  await expand.focus();
  await expect(page.getByRole("tooltip")).toBeHidden();
  await page.screenshot({
    path: "test-results/f3.1/desktop-collapsed.png",
    animations: "disabled",
  });

  const menuButton = page.getByRole("button", { name: "Account menu" });
  await menuButton.focus();
  await page.keyboard.press("ArrowDown");
  const menu = page.getByRole("menu");
  await expect(menu.getByText("river@example.invalid")).toBeVisible();
  await expect(menu.getByText("Customer")).toBeVisible();
  await page.screenshot({ path: "test-results/f3.1/account-menu.png", animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(menuButton).toBeFocused();
  await menuButton.click();
  await menu.getByRole("menuitem", { name: "My Account" }).click();
  await expect(page.getByRole("heading", { name: "Account details" })).toBeVisible();
  const breadcrumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(breadcrumbs.getByText("Account details")).toHaveAttribute("aria-current", "page");
  await breadcrumbs.getByRole("link", { name: "My Overview" }).click();
  await expect(page.getByRole("main")).toBeFocused();

  await menuButton.click();
  await menu.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page, "avery@example.invalid");
  await expect(expand).toBeVisible();
  await expect(page.getByText("river@example.invalid")).toHaveCount(0);
  await expand.click();
  await expect(collapse).toBeFocused();
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
  const workspaceReads = [
    "/api/v1/dashboard/summary",
    "/api/v1/dashboard/analytics",
    "/api/v1/executions",
    "/api/v1/policy/readiness",
    "/api/v1/resources/orders",
    "/api/v1/runtime",
  ];
  expect(unexpectedRequests.filter((path) => !workspaceReads.includes(path))).toEqual([]);
});

test("mobile drawer traps focus, restores it on Escape, and closes on navigation or desktop resize", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await mockAuthApi(page);
  await page.goto("/");
  await signIn(page, "river@example.invalid");
  await expect(page.getByRole("heading", { name: "My Overview" })).toBeVisible();
  const trigger = page.getByRole("button", { name: "Open navigation" });
  const dialog = page.getByRole("dialog", { name: "Workspace navigation" });
  await expect(page.getByRole("navigation", { name: "Application" })).toHaveCount(0);
  await page.screenshot({
    path: "test-results/f3.1/mobile-closed.png",
    animations: "disabled",
    fullPage: true,
  });
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  const close = dialog.getByRole("button", { name: "Close panel" });
  await close.focus();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("link", { name: "X-Factor overview" })).toBeFocused();
  await page.screenshot({ path: "test-results/f3.1/mobile-open.png", animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();

  const menu = page.getByRole("menu");
  const account = page.getByRole("button", { name: "Account menu" });
  await account.click();
  const menuBounds = await menu.boundingBox();
  expect(menuBounds).not.toBeNull();
  expect(menuBounds!.x).toBeGreaterThanOrEqual(0);
  expect(menuBounds!.x + menuBounds!.width).toBeLessThanOrEqual(375);
  await page.keyboard.press("Escape");
  await expect(account).toBeFocused();

  await trigger.click();
  await dialog
    .getByRole("navigation", { name: "Application" })
    .getByRole("link", { name: "My Account" })
    .click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Account details" })).toBeVisible();
  await expect(page.getByRole("main")).toBeFocused();
  await trigger.click();
  await page.setViewportSize({ width: 1024, height: 900 });
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Application" })).toBeVisible();
  await page.setViewportSize({ width: 768, height: 900 });
  await expect(trigger).toBeVisible();
  await expect(dialog).toBeHidden();
});

test("approver sees verified identity and the approval workspace without customer actions", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 950 });
  await mockAuthApi(page, { roleForEmail: () => "APPROVER" });
  await page.goto("/account");
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page, "reviewer@example.invalid");
  await expect(page).toHaveURL(/\/account$/);
  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Approval Overview" })
    .click();
  await expect(
    page.getByRole("region", { name: "Your account" }).getByText("Approver"),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Approval Overview" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "New Resolution" })).toHaveCount(0);
  await expect(
    page
      .getByRole("navigation", { name: "Application" })
      .getByRole("link", { name: "Human Approval Center" }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/f3.1/approver-workspace.png",
    animations: "disabled",
  });
  await page.goto("/approvals");
  await page.route("**/api/v1/approvals", (route) => route.fulfill({ json: [] }));
  await signIn(page, "reviewer@example.invalid");
  await expect(page.getByRole("heading", { name: "Human Approval Center" })).toBeVisible();
  await expect(page.getByText("No actionable approvals")).toBeVisible();
});

test("skip link and reduced motion work inside the authenticated shell", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockAuthApi(page);
  await page.goto("/");
  await signIn(page, "river@example.invalid");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await skip.focus();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  const sidebar = page.getByRole("complementary");
  const duration = await sidebar.evaluate((element) =>
    Number.parseFloat(getComputedStyle(element).transitionDuration),
  );
  expect(duration).toBeLessThanOrEqual(0.00001);
});
