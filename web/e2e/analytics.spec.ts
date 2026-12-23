import { mkdirSync } from "node:fs";
import type { Response as PlaywrightResponse } from "@playwright/test";
import type { DashboardAnalyticsResponse } from "../src/api/generated";
import { expect, isolatedSession, test } from "./fixtures";

test.use({ screenshot: "off" });

async function login(page, account: { email: string; password: string }) {
  await page.goto("/");
  await page.getByLabel("Email address").fill(account.email);
  await page.getByRole("textbox", { name: "Password" }).fill(account.password);
  const loginResponse = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/v1/auth/login",
  );
  await page.getByRole("textbox", { name: "Password" }).press("Enter");
  expect((await loginResponse).status()).toBe(200);
}

async function signOut(page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
}

function zeroAnalytics(rangeDays: 30 | 90 = 30): DashboardAnalyticsResponse {
  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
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
  const outcomes = ["VERIFIED", "FAILED", "INCONCLUSIVE", "NOT_APPLICABLE"] as const;
  return {
    range_days: rangeDays,
    start_at: new Date(today.getTime() - (rangeDays - 1) * 86_400_000).toISOString(),
    end_at: now.toISOString(),
    timezone: "UTC",
    total_executions: 0,
    status_distribution: statuses.map((status) => ({ status, count: 0 })),
    activity: Array.from({ length: rangeDays }, (_, offset) => ({
      date: new Date(today.getTime() - (rangeDays - 1 - offset) * 86_400_000)
        .toISOString()
        .slice(0, 10),
      created_count: 0,
    })),
    recent_executions: [],
    verification_attempts: 0,
    verification_outcomes: outcomes.map((status) => ({ status, count: 0 })),
  };
}

test("real FastAPI analytics are scoped per role, bounded by range, and session isolated", async ({
  page,
}) => {
  const { accounts } = isolatedSession();
  const externalRequests: string[] = [];
  const browserErrors: string[] = [];
  const analyticsResponses: PlaywrightResponse[] = [];
  page.on("request", (request) => {
    if (!new URL(request.url()).hostname.match(/^(127\.0\.0\.1|localhost)$/))
      externalRequests.push(request.url());
  });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("response", (response) => {
    if (new URL(response.url()).pathname === "/api/v1/dashboard/analytics")
      analyticsResponses.push(response);
  });
  const cases = [
    ["CUSTOMER", "My Overview", 1],
    ["CUSTOMER_B", "My Overview", 2],
    ["APPROVER", "Approval Overview", 1],
    ["ADMIN", "Operations Overview", 3],
  ] as const;

  for (const [role, heading, expected] of cases) {
    const previousResponseCount = analyticsResponses.length;
    await login(page, accounts[role]);
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    await expect.poll(() => analyticsResponses.length).toBeGreaterThan(previousResponseCount);
    const response = analyticsResponses.at(-1)!;
    expect(new URL(response.url()).searchParams.get("range_days")).toBe("30");
    expect(response.status()).toBe(200);
    const payload = (await response.json()) as DashboardAnalyticsResponse;
    expect(payload.total_executions).toBe(expected);
    expect(payload.status_distribution.reduce((sum, item) => sum + item.count, 0)).toBe(expected);
    expect(payload.activity).toHaveLength(30);
    expect(payload.recent_executions.length).toBeLessThanOrEqual(10);
    expect(JSON.stringify(payload)).not.toContain("isolated dashboard fixture");
    if (role === "ADMIN") {
      expect(payload.verification_attempts).toBe(2);
      expect(payload.verification_outcomes).toContainEqual({ status: "VERIFIED", count: 1 });
      expect(payload.verification_outcomes).toContainEqual({ status: "INCONCLUSIVE", count: 1 });
    }
    if (role !== "ADMIN") await page.getByText("Execution analytics", { exact: true }).click();
    await expect(page.getByRole("region", { name: "Recent execution activity" })).toBeVisible();
    await signOut(page);
  }
  expect(analyticsResponses).toHaveLength(4);

  await login(page, accounts.CUSTOMER_B);
  await expect.poll(() => analyticsResponses.length).toBe(5);
  await page.getByText("Execution analytics", { exact: true }).click();
  await expect(page.getByText("2 in the selected 30-day window · UTC dates")).toBeVisible();
  const sevenDayResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === "/api/v1/dashboard/analytics" && url.searchParams.get("range_days") === "7"
    );
  });
  const range = page.getByLabel("Date range (UTC)");
  await range.focus();
  await range.press("Home");
  await range.press("Enter");
  const changed = await sevenDayResponse;
  await expect.poll(() => analyticsResponses.length).toBe(6);
  expect(changed.status()).toBe(200);
  expect((await changed.json()).total_executions).toBe(1);
  await expect(page.getByText("1 in the selected 7-day window · UTC dates")).toBeVisible();
  expect(externalRequests).toEqual([]);
  expect(browserErrors).toEqual([]);
});

test("captures real role dashboards in both themes", async ({ page }) => {
  mkdirSync("test-results/f4.2", { recursive: true });
  const { accounts } = isolatedSession();
  const roles = [
    ["customer", accounts.CUSTOMER, "My Overview"],
    ["approver", accounts.APPROVER, "Approval Overview"],
    ["administrator", accounts.ADMIN, "Operations Overview"],
  ] as const;
  for (const [role, account, heading] of roles) {
    const rolePage = await page.context().newPage();
    await rolePage.setViewportSize({ width: 1440, height: 1000 });
    await login(rolePage, account);
    await expect(rolePage.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    const analyticsTitle =
      role === "customer"
        ? "My execution activity"
        : role === "approver"
          ? "Scoped execution activity"
          : "Execution activity";
    if (role !== "administrator")
      await rolePage.getByText("Execution analytics", { exact: true }).click();
    await expect(rolePage.getByRole("region", { name: analyticsTitle, exact: true })).toBeVisible();
    for (const theme of ["dark", "light"] as const) {
      await rolePage.getByRole("combobox", { name: "Color theme" }).click();
      await rolePage.getByRole("option", { name: theme === "dark" ? "Dark" : "Light" }).click();
      await rolePage.screenshot({
        path: `test-results/f4.2/${role}-${theme}.png`,
        fullPage: true,
        animations: "disabled",
      });
    }
    await rolePage.close();
  }
});

test("captures analytics sections and truthful empty and error states", async ({ page }) => {
  mkdirSync("test-results/f4.2", { recursive: true });
  const { accounts } = isolatedSession();
  await login(page, accounts.ADMIN);
  await expect(page.getByRole("region", { name: "Executions created over time" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Current status distribution" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Recent execution activity" })).toBeVisible();
  await page.getByRole("region", { name: "Executions created over time" }).screenshot({
    path: "test-results/f4.2/execution-activity-chart.png",
    animations: "disabled",
  });
  await page.getByRole("region", { name: "Current status distribution" }).screenshot({
    path: "test-results/f4.2/execution-status-distribution.png",
    animations: "disabled",
  });
  await page.getByRole("region", { name: "Recent execution activity" }).screenshot({
    path: "test-results/f4.2/recent-activity.png",
    animations: "disabled",
  });
  await page.getByLabel("Date range (UTC)").selectOption("7");
  await expect(page.getByText("2 in the selected 7-day window · UTC dates")).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: "test-results/f4.2/date-range-filtering.png",
    fullPage: true,
    animations: "disabled",
  });

  await page.unrouteAll();
  await page.route("**/api/v1/dashboard/analytics?range_days=90", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(zeroAnalytics(90)),
    }),
  );
  await page.getByLabel("Date range (UTC)").selectOption("90");
  await expect(page.getByRole("heading", { name: "No analytics for this period" })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: "test-results/f4.2/empty-analytics-state.png",
    fullPage: true,
    animations: "disabled",
  });

  await page.unrouteAll();
  await page.route("**/api/v1/dashboard/analytics?range_days=90", (route) => route.abort());
  await page.getByRole("button", { name: "Refresh analytics" }).click();
  await expect(page.getByRole("heading", { name: "Analytics unavailable" })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: "test-results/f4.2/analytics-error-state.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.unrouteAll();
});

test("captures mobile dashboards for all roles without horizontal overflow", async ({ page }) => {
  mkdirSync("test-results/f4.2", { recursive: true });
  const { accounts } = isolatedSession();
  const roles = [
    ["customer", accounts.CUSTOMER, "My Overview"],
    ["approver", accounts.APPROVER, "Approval Overview"],
    ["administrator", accounts.ADMIN, "Operations Overview"],
  ] as const;
  for (const [role, account, heading] of roles) {
    const rolePage = await page.context().newPage();
    await rolePage.setViewportSize({ width: 375, height: 812 });
    await login(rolePage, account);
    await expect(rolePage.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    await expect
      .poll(() => rolePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
    await rolePage.screenshot({
      path: `test-results/f4.2/${role}-mobile.png`,
      fullPage: true,
      animations: "disabled",
    });
    await rolePage.close();
  }
});

test("keeps analytics charts and controls within representative responsive viewports", async ({
  page,
}) => {
  const { accounts } = isolatedSession();
  await login(page, accounts.ADMIN);
  await expect(page.getByRole("region", { name: "Execution activity", exact: true })).toBeVisible();
  for (const width of [375, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
    const chartBox = await page
      .getByRole("region", { name: "Executions created over time" })
      .boundingBox();
    expect(chartBox?.width).toBeGreaterThan(200);
    expect(chartBox?.height).toBeGreaterThan(240);
  }
  const details = page.getByText("View daily activity data");
  await details.focus();
  await details.press("Space");
  await expect(
    page.getByRole("table", { name: "Execution records created for each UTC date" }),
  ).toBeVisible();
});
