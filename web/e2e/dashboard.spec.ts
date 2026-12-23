import { mkdirSync } from "node:fs";
import { expect, isolatedSession, test } from "./fixtures";

test.use({ screenshot: "off" });

async function login(page, account: { email: string; password: string }) {
  await page.goto("/");
  await page.getByLabel("Email address").fill(account.email);
  await page.getByRole("textbox", { name: "Password" }).fill(account.password);
  await page.getByRole("textbox", { name: "Password" }).press("Enter");
}

async function signOut(page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
}

test("captures the three actual role dashboards in both themes", async ({ page }) => {
  mkdirSync("test-results/f4.1", { recursive: true });
  const { accounts } = isolatedSession();
  await page.setViewportSize({ width: 1440, height: 1000 });
  const roles = [
    ["customer", accounts.CUSTOMER, "My Overview"],
    ["approver", accounts.APPROVER, "Approval Overview"],
    ["administrator", accounts.ADMIN, "Operations Overview"],
  ] as const;
  const monitoredPaths = [
    "/api/v1/dashboard/summary",
    "/api/v1/runtime",
    "/api/v1/policy/readiness",
    "/health",
    "/health/ready",
  ];
  const successfulResponses = new Map<string, number>();
  page.on("response", (response) => {
    const pathname = new URL(response.url()).pathname;
    if (response.ok() && monitoredPaths.includes(pathname)) {
      successfulResponses.set(pathname, (successfulResponses.get(pathname) ?? 0) + 1);
    }
  });
  for (const [role, account, heading] of roles) {
    await login(page, account);
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    await expect(
      page.getByRole("article", {
        name: role === "customer" ? "My executions metric" : "Executions metric",
        exact: true,
      }),
    ).toContainText(role === "administrator" ? "3" : role === "customer" ? "1" : "1");
    for (const theme of ["dark", "light"] as const) {
      await page.getByRole("combobox", { name: "Color theme" }).click();
      await page.getByRole("option", { name: theme === "dark" ? "Dark" : "Light" }).click();
      await page.screenshot({
        path: `test-results/f4.1/${role}-${theme}.png`,
        fullPage: true,
        animations: "disabled",
      });
    }
    await signOut(page);
  }
  expect(successfulResponses.get("/api/v1/dashboard/summary")).toBe(3);
  expect(successfulResponses.get("/api/v1/runtime")).toBe(3);
  expect(successfulResponses.get("/api/v1/policy/readiness")).toBe(3);
  expect(successfulResponses.get("/health")).toBe(3);
  expect(successfulResponses.get("/health/ready")).toBe(3);
});

test("captures mobile dashboards and independent loading/error/degraded panels", async ({
  page,
}) => {
  mkdirSync("test-results/f4.1", { recursive: true });
  const { accounts } = isolatedSession();
  await page.setViewportSize({ width: 375, height: 812 });
  for (const [role, account, heading] of [
    ["customer", accounts.CUSTOMER, "My Overview"],
    ["approver", accounts.APPROVER, "Approval Overview"],
    ["administrator", accounts.ADMIN, "Operations Overview"],
  ] as const) {
    await login(page, account);
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    await page.screenshot({
      path: `test-results/f4.1/${role}-mobile.png`,
      fullPage: true,
      animations: "disabled",
    });
    await signOut(page);
  }
  const account = accounts.ADMIN;
  await page.route("**/api/v1/dashboard/summary", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fallback();
  });
  await login(page, account);
  await expect(page.getByLabel("Loading Executions")).toBeVisible();
  await page.screenshot({
    path: "test-results/f4.1/loading.png",
    fullPage: true,
    animations: "disabled",
  });
  await signOut(page);
  await page.unrouteAll();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route("**/api/v1/runtime", (route) => route.abort());
  await page.route("**/health/ready", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "ready", database: "connected" }),
    }),
  );
  await login(page, account);
  await expect(page.getByText("Runtime status unavailable")).toBeVisible();
  await expect(page.getByText(/Database readiness: Ready/)).toBeVisible();
  await page.screenshot({
    path: "test-results/f4.1/panel-error.png",
    fullPage: true,
    animations: "disabled",
  });

  await page.unroute("**/api/v1/runtime");
  await page.route("**/health/ready", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ status: "unhealthy", database: "disconnected" }),
    }),
  );
  await page.getByRole("button", { name: "Refresh dashboard" }).click();
  await expect(page.getByText(/Simulation \(DEMO\)/)).toBeVisible();
  await expect(page.getByText(/Database readiness: Not ready/)).toBeVisible();
  await page.screenshot({
    path: "test-results/f4.1/degraded-readiness.png",
    fullPage: true,
    animations: "disabled",
  });
  await expect(page.getByRole("status", { name: /Application status: Degraded/ })).toBeVisible();
});

test("keeps dashboard content responsive from phone through wide desktop", async ({ page }) => {
  const { accounts } = isolatedSession();
  await login(page, accounts.ADMIN);
  await expect(
    page.getByRole("heading", { name: "Operations Overview", exact: true }),
  ).toBeVisible();
  for (const width of [375, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);
});
