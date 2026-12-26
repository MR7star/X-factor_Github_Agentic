import { mkdirSync } from "node:fs";
import { expect, test as base, type APIRequestContext, type Page } from "@playwright/test";
import { startIsolatedSession } from "./global-setup.mjs";
import type { isolatedSession as defaultSession } from "./fixtures";

type Session = ReturnType<typeof defaultSession>;
let fixture: Session | undefined;
const test = base.extend<object, { visualSession: Session }>({
  visualSession: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, provide) => {
      const { session, cleanup } = await startIsolatedSession({
        executionHistory: true,
        production: true,
      });
      fixture = session as Session;
      try {
        await provide(fixture);
      } finally {
        await cleanup();
      }
    },
    { scope: "worker", timeout: 120_000 },
  ],
  baseURL: async ({ visualSession }, provide) => provide(visualSession.baseURL),
});

function session() {
  if (!fixture) throw new Error("The isolated visual fixture is unavailable.");
  return fixture;
}
async function login(page: Page, role: keyof Session["accounts"], path: string) {
  await page.goto(path);
  const account = session().accounts[role];
  await page.getByLabel("Email address").fill(account.email);
  await page.getByRole("textbox", { name: "Password" }).fill(account.password);
  await page.getByRole("textbox", { name: "Password" }).press("Enter");
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
}
async function signOut(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByLabel("Email address")).toBeVisible();
}
async function navigate(page: Page, path: string) {
  if (page.viewportSize()!.width < 1024) {
    await page.getByRole("button", { name: "Open navigation" }).click();
    await page
      .getByRole("dialog", { name: "Workspace navigation" })
      .locator(`a[href="${path}"]`)
      .first()
      .click();
  } else {
    await page.locator("#desktop-sidebar").locator(`a[href="${path}"]`).first().click();
  }
  await expect(page).toHaveURL(new RegExp(`${path.replaceAll("/", "\\/")}(?:$|\\?)`));
  await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
}
async function capture(page: Page, number: number, name: string) {
  mkdirSync("test-results/f11.1", { recursive: true });
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("status", { name: /^Loading / })).toHaveCount(0);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await page.screenshot({
    path: `test-results/f11.1/${String(number).padStart(2, "0")}-${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
}
async function bearer(request: APIRequestContext, role: keyof Session["accounts"]) {
  const response = await request.post("/api/v1/auth/login", { data: session().accounts[role] });
  expect(response.status()).toBe(200);
  return { Authorization: `Bearer ${(await response.json()).access_token}` };
}

test("complete role and viewport visual review uses isolated persisted workflows", async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const external: string[] = [];
  page.on("request", (entry) => {
    const url = new URL(entry.url());
    if (url.origin !== session().baseURL) external.push(url.origin);
  });
  await page.goto("/login");
  await capture(page, 1, "login");
  await login(page, "CUSTOMER", "/");
  await capture(page, 2, "customer-dashboard-dark");
  await page.getByRole("combobox", { name: "Color theme" }).click();
  await page.getByRole("option", { name: "Light", exact: true }).click();
  await capture(page, 3, "customer-dashboard-light");
  await navigate(page, "/enterprise/profile");
  await expect(page.getByRole("main")).toContainText("Customer Profile");
  for (const path of ["/enterprise/orders", "/enterprise/payments", "/enterprise/refunds"]) {
    await navigate(page, path);
    await expect(page.getByRole("main")).not.toContainText("Service unavailable");
  }
  await navigate(page, "/policies");
  await capture(page, 4, "policy-intelligence");
  await navigate(page, "/resolution");
  await capture(page, 5, "resolution-submission");
  await page
    .getByLabel("Issue description")
    .fill("A damaged product needs replacement on E2E-A-0.");
  await page.getByRole("button", { name: "Review request" }).click();
  const created = page.waitForResponse(
    (res) => res.url().endsWith("/api/v1/executions") && res.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Confirm and submit" }).click();
  const submitted = await created;
  expect(submitted.status()).toBe(201);
  const pending = (await submitted.json()) as { execution_id: string; approval_id: string };
  await page.getByRole("link", { name: "View execution record" }).click();
  await expect(page.getByRole("heading", { name: "Execution record", exact: true })).toBeVisible();
  await capture(page, 6, "customer-pending-execution-detail");
  await page.getByRole("main").getByRole("link", { name: "Verification Center" }).click();
  await expect(page.getByRole("heading", { name: "Selected execution" })).toBeVisible();
  await expect(page.getByText(/0 loaded attempt\(s\) for this execution/)).toBeVisible();
  await capture(page, 7, "verification-center-pending");
  await page.getByRole("main").getByRole("link", { name: "Audit Center" }).click();
  await capture(page, 8, "audit-center-pending");
  await navigate(page, "/requests");
  await capture(page, 9, "execution-history");
  await navigate(page, "/settings");
  await capture(page, 10, "customer-settings");
  await navigate(page, "/help");
  await capture(page, 11, "customer-help");
  await page.setViewportSize({ width: 375, height: 900 });
  const mobileBreadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
  const currentPage = mobileBreadcrumb.locator('[aria-current="page"]');
  await expect(currentPage).toBeInViewport();
  await expect(currentPage).toHaveText("Help");
  await expect(mobileBreadcrumb.getByRole("link")).toHaveCount(0);
  await page.getByRole("button", { name: "Open navigation" }).click();
  await capture(page, 12, "mobile-navigation");
  await page.keyboard.press("Escape");
  await navigate(page, "/requests");
  await page
    .locator(`a[href="/resolution/executions/${pending.execution_id}"]:visible`)
    .first()
    .click();
  await capture(page, 13, "mobile-execution-detail");
  await navigate(page, "/settings");
  await capture(page, 14, "mobile-settings");
  await navigate(page, "/help");
  await capture(page, 15, "mobile-help");
  await signOut(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, "APPROVER", "/");
  await capture(page, 16, "approver-dashboard");
  await navigate(page, "/approvals");
  await expect(page.getByRole("link", { name: pending.approval_id, exact: true })).toBeVisible();
  await capture(page, 17, "approval-queue");
  await page.getByRole("link", { name: pending.approval_id, exact: true }).click();
  await expect(page.getByRole("button", { name: "Review approval" })).toBeVisible();
  await capture(page, 18, "approval-detail");
  await page.setViewportSize({ width: 375, height: 900 });
  await page.getByRole("button", { name: "Review approval" }).click();
  await expect(page.getByRole("dialog", { name: "Confirm approval" })).toBeVisible();
  await capture(page, 19, "mobile-approval-dialog");
  await page.keyboard.press("Escape");
  const approver = await bearer(request, "APPROVER");
  const approved = await request.post(`/api/v1/approvals/${pending.approval_id}/approve`, {
    headers: approver,
    data: { reason: "Fictional visual review" },
  });
  expect(approved.status()).toBe(200);
  await signOut(page);
  const customer = await bearer(request, "CUSTOMER");
  const resumed = await request.post(`/api/v1/executions/${pending.execution_id}/resume`, {
    headers: customer,
  });
  expect(resumed.status()).toBe(200);
  await login(page, "CUSTOMER", `/verification?execution=${pending.execution_id}`);
  await expect(page.getByRole("list", { name: "Loaded verification outcomes" })).toContainText(
    "1 verified loaded attempts",
  );
  await page.getByText("Inspect recorded verification evidence").click();
  await capture(page, 20, "mobile-verification-evidence");
  await page.getByRole("main").getByRole("link", { name: "Audit Center" }).click();
  await page.getByText("Inspect recorded event").first().click();
  await capture(page, 21, "mobile-audit-inspection");
  await signOut(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, "ADMIN", "/");
  await capture(page, 22, "administrator-dashboard");
  await navigate(page, "/enterprise/products");
  await expect(page.getByText(/Showing \d+ of \d+ loaded products\./)).toBeVisible();
  await capture(page, 23, "products");
  await navigate(page, "/enterprise/inventory");
  await capture(page, 24, "inventory");
  await navigate(page, "/enterprise/warehouses");
  await capture(page, 25, "warehouses");
  for (const path of [
    "/enterprise/orders",
    "/enterprise/payments",
    "/enterprise/refunds",
    "/audit",
    "/verification",
    "/settings",
    "/help",
  ])
    await navigate(page, path);
  for (const width of [375, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    if (width >= 768) {
      expect(
        await page
          .getByRole("navigation", { name: "Breadcrumb" })
          .evaluate((element) => element.getBoundingClientRect().width),
      ).toBeGreaterThan(1);
    }
  }
  expect(external).toEqual([]);
  console.log("F11.1 visual captures", 25);
});
