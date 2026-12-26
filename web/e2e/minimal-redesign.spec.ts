import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, isolatedSession, test } from "./fixtures";

const output = "test-results/layout-polish";
const widths = [320, 375, 768, 1024, 1440, 1920];

async function theme(page: Page, mode: "light" | "dark") {
  await page.getByRole("combobox", { name: "Color theme" }).click();
  await page
    .getByRole("option", { name: mode === "light" ? "Light" : "Dark", exact: true })
    .click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
  await page.getByRole("combobox", { name: "Color theme" }).blur();
}

async function capture(page: Page, name: string) {
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(1);
  await page.screenshot({ path: `${output}/${name}.png`, fullPage: true, animations: "disabled" });
}

test("login and signup share an accessible responsive layout in both themes", async ({ page }) => {
  mkdirSync(output, { recursive: true });
  for (const [path, heading] of [
    ["login", "Welcome back"],
    ["signup", "Create your account"],
  ]) {
    await page.goto(`/${path}`);
    const title = page.getByRole("heading", { name: heading, level: 1 });
    await expect(title).toBeVisible();
    for (const mode of ["dark", "light"] as const) {
      await theme(page, mode);
      for (const width of widths) {
        await page.setViewportSize({ width, height: width === 375 ? 812 : 960 });
        const form = page.locator("form");
        await expect(form.getByRole("button", { name: /show password/i })).toBeInViewport();
        const [input, toggle] = await Promise.all([
          form.getByLabel("Password", { exact: true }).boundingBox(),
          form.getByRole("button", { name: /show password/i }).boundingBox(),
        ]);
        expect(input).not.toBeNull();
        expect(toggle).not.toBeNull();
        expect(
          Math.abs(input!.y + input!.height / 2 - toggle!.y - toggle!.height / 2),
        ).toBeLessThan(1);
        await capture(page, `${path}-${width}-${mode}`);
      }
    }
  }
});

test("role dashboards and resolution composer fit the supported widths", async ({ page }) => {
  test.setTimeout(90_000);
  mkdirSync(output, { recursive: true });
  const { accounts } = isolatedSession();
  for (const [role, heading] of [
    ["CUSTOMER", "My Overview"],
    ["APPROVER", "Approval Overview"],
    ["ADMIN", "Operations Overview"],
  ] as const) {
    await page.goto("/login");
    await page.getByLabel("Email address").fill(accounts[role].email);
    await page.getByRole("textbox", { name: "Password" }).fill(accounts[role].password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    await expect(
      page.getByRole("article", {
        name: role === "CUSTOMER" ? "My executions metric" : "Executions metric",
        exact: true,
      }),
    ).toContainText(role === "ADMIN" ? "3" : "1");
    for (const mode of ["dark", "light"] as const) {
      await theme(page, mode);
      for (const width of widths) {
        await page.setViewportSize({ width, height: width === 375 ? 812 : 960 });
        const [breadcrumb, title, accountMenu] = await Promise.all([
          page.getByRole("navigation", { name: "Breadcrumb" }).boundingBox(),
          page.getByRole("heading", { name: heading, exact: true }).boundingBox(),
          page.getByRole("button", { name: "Account menu" }).boundingBox(),
        ]);
        expect(breadcrumb).not.toBeNull();
        expect(title).not.toBeNull();
        expect(accountMenu).not.toBeNull();
        if (width < 640 || width >= 1024)
          expect(Math.abs(breadcrumb!.x - title!.x)).toBeLessThan(1);
        if (width >= 640) {
          expect(
            Math.abs(
              breadcrumb!.y + breadcrumb!.height / 2 - accountMenu!.y - accountMenu!.height / 2,
            ),
          ).toBeLessThan(1);
          const toolbar = await page.getByRole("banner").boundingBox();
          expect(toolbar!.height).toBeLessThanOrEqual(64);
        }
        await capture(page, `${role.toLowerCase()}-${width}-${mode}`);
      }
    }
    if (role === "CUSTOMER") {
      await page.getByRole("link", { name: "New Resolution Request", exact: true }).click();
      await expect(page.getByLabel("Issue description")).toBeVisible();
      for (const width of [375, 1440]) {
        await page.setViewportSize({ width, height: 960 });
        await capture(page, `resolution-${width}-light`);
      }
    }
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login$/);
  }
});
