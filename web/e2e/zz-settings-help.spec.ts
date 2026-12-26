import { mkdirSync } from "node:fs";
import { expect, test as base, type Page } from "@playwright/test";
import { startIsolatedSession } from "./global-setup.mjs";
import type { isolatedSession as defaultSession } from "./fixtures";

type Session = ReturnType<typeof defaultSession>;
let fixture: Session | undefined;
const test = base.extend<object, { settingsSession: Session }>({
  settingsSession: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, provide) => {
      const { session, cleanup } = await startIsolatedSession({ production: true });
      fixture = session as Session;
      try {
        await provide(fixture);
      } finally {
        await cleanup();
      }
    },
    { scope: "worker", timeout: 120_000 },
  ],
  baseURL: async ({ settingsSession }, provide) => provide(settingsSession.baseURL),
});
function session() {
  if (!fixture) throw new Error("The isolated settings fixture is unavailable.");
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
async function capture(page: Page, name: string) {
  mkdirSync("test-results/f10", { recursive: true });
  await page.screenshot({
    path: `test-results/f10/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
}

test("settings and help respect roles, local appearance, and read-only contracts", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const requests: string[] = [];
  const external: string[] = [];
  page.on("request", (entry) => {
    const url = new URL(entry.url());
    if (url.origin !== session().baseURL) external.push(url.origin);
    if (url.pathname.startsWith("/api/v1/") || url.pathname.startsWith("/health"))
      requests.push(`${entry.method()} ${url.pathname}`);
  });
  await login(page, "CUSTOMER", "/settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("main").getByText(session().accounts.CUSTOMER.email)).toBeVisible();
  await expect(page.getByText("Database ready")).toBeVisible();
  // The shared toolbar reads runtime mode for every role. Settings must not expose
  // the detailed configuration or initiate an additional runtime request for customers.
  await expect(page.getByRole("heading", { name: "Runtime information" })).toHaveCount(0);
  expect(requests.filter((item) => item === "GET /api/v1/runtime")).toHaveLength(1);
  await capture(page, "01-customer-settings-dark");
  await page.getByRole("button", { name: /Light Use the light/ }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await login(page, "CUSTOMER", "/settings");
  await expect(page.getByRole("button", { name: /Light Use the light/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await capture(page, "02-customer-settings-light");
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Help" }).click();
  await expect(page.getByRole("heading", { name: "Help Center" })).toBeVisible();
  await expect(page.getByText(/You cannot approve your own request/)).toBeVisible();
  await capture(page, "03-customer-help");
  await signOut(page);
  await login(page, "APPROVER", "/help");
  await expect(
    page.getByRole("main").getByRole("link", { name: "Human Approval Center" }),
  ).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Audit Center" })).toBeVisible();
  await capture(page, "04-approver-help");
  await signOut(page);
  await login(page, "ADMIN", "/settings");
  await expect(page.getByText(/Execution mode: Simulation/)).toBeVisible();
  expect(requests.filter((item) => item === "GET /api/v1/runtime").length).toBeGreaterThan(0);
  await capture(page, "05-admin-runtime");
  for (const width of [375, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
  await page.setViewportSize({ width: 375, height: 900 });
  await capture(page, "06-mobile-settings");
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Help" }).click();
  await expect(page.getByRole("heading", { name: "Help Center" })).toBeVisible();
  await capture(page, "07-mobile-help");
  expect(requests.filter((item) => item.startsWith("POST ") && !item.includes("/auth/"))).toEqual(
    [],
  );
  expect(external).toEqual([]);
});
