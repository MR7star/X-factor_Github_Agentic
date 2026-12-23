import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, isolatedSession, test } from "./fixtures";

const dashboards = {
  CUSTOMER: "My Overview",
  APPROVER: "Approval Overview",
  ADMIN: "Operations Overview",
} as const;

async function login(page: Page, role: keyof typeof dashboards) {
  const account = isolatedSession().accounts[role];
  await page.getByLabel("Email address").fill(account.email);
  await page.getByRole("textbox", { name: "Password" }).fill(account.password);
  await page.getByRole("textbox", { name: "Password" }).press("Enter");
  await expect(page.getByRole("heading", { name: dashboards[role], exact: true })).toBeVisible();
}

async function signOut(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
}

test("account switches land on the new role dashboard and browser Back cannot restore the old session", async ({
  page,
}) => {
  await page.goto("/approvals");
  await login(page, "CUSTOMER");
  await page.evaluate(() => {
    window.history.pushState(null, "", "/approvals");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();
  await signOut(page);
  await login(page, "APPROVER");
  await expect(page).toHaveURL(/\/$/);
  await signOut(page);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "My Overview" })).toHaveCount(0);
  await login(page, "APPROVER");
  await signOut(page);
  await login(page, "ADMIN");
  await expect(page).toHaveURL(/\/$/);
});

test("captures isolated role and theme baselines at representative desktop, tablet and mobile widths", async ({
  page,
}) => {
  test.setTimeout(240_000);
  mkdirSync("test-results/redesign-after", { recursive: true });
  for (const [role, heading] of Object.entries(dashboards) as [keyof typeof dashboards, string][]) {
    for (const width of [1440, 1024, 768, 375]) {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
      for (const theme of ["dark", "light"] as const) {
        await page.goto("/login");
        await login(page, role);
        await page.getByRole("combobox", { name: "Color theme" }).click();
        await page
          .getByRole("option", { name: theme === "dark" ? "Dark" : "Light", exact: true })
          .click();
        await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
        await expect
          .poll(() =>
            page.evaluate(
              () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
            ),
          )
          .toBeLessThanOrEqual(1);
        await page.screenshot({
          path: `test-results/redesign-after/${role.toLowerCase()}-${width}-${theme}.png`,
          fullPage: true,
          animations: "disabled",
        });
        await signOut(page);
      }
    }
  }
});

test("full identifiers stay available without mobile horizontal overflow", async ({ page }) => {
  const account = isolatedSession().accounts.ADMIN;
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/login");
  await page.getByLabel("Email address").fill(account.email);
  await page.getByRole("textbox", { name: "Password" }).fill(account.password);
  await page.getByRole("textbox", { name: "Password" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Operations Overview" })).toBeVisible();
  for (const path of [
    "/approvals",
    "/enterprise/orders",
    "/enterprise/payments",
    "/enterprise/refunds",
    "/verification",
    "/audit",
  ]) {
    await page.getByRole("button", { name: "Open navigation" }).click();
    await page
      .getByRole("dialog", { name: "Workspace navigation" })
      .locator(`a[href="${path}"]`)
      .first()
      .click();
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      )
      .toBeLessThanOrEqual(1);
  }
  const fullId = await page.locator('[aria-label^="execution ID: "]').first().getAttribute("title");
  expect(fullId).toMatch(/^[0-9a-f-]{36}$/i);
});
