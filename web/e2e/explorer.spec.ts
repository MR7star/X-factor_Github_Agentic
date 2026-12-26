import type { Page } from "@playwright/test";
import { expect, isolatedSession, navigateInSession, test } from "./fixtures";

const path = "/enterprise/orders";
const resources = "/api/v1/resources";
const screenshots = "test-results/f5.1/";
const a = "E2E-A-0";
const b = "E2E-B-1";
const view = "View details for ";

async function login(
  page: Page,
  role: keyof ReturnType<typeof isolatedSession>["accounts"],
  destination = "/",
) {
  const account = isolatedSession().accounts[role];
  await page.goto(destination);
  await page.getByLabel("Email address").fill(account.email);
  await page.getByRole("textbox", { name: "Password" }).fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
}

async function logout(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
}

async function theme(page: Page, value: "Dark" | "Light") {
  await page.getByRole("combobox", { name: "Color theme" }).click();
  await page.getByRole("option", { name: value, exact: true }).click();
}

async function capture(page: Page, filename: string) {
  await page.screenshot({
    path: screenshots + filename + ".png",
    fullPage: true,
    animations: "disabled",
  });
}

test("customer profile, dashboard link, order filters and detail use actual data", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 980 });
  const requested: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== isolatedSession().baseURL) errors.push(url.origin);
    if (/^\/api\/v1\/resources\/(products|inventory|warehouses)$/.test(url.pathname)) {
      errors.push(url.pathname);
    }
  });
  page.on("requestfinished", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith(resources)) requested.push(url.pathname + url.search);
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await login(page, "CUSTOMER");
  await expect(page.getByRole("heading", { name: "My Overview" })).toBeVisible();
  await page.getByRole("link", { name: "Customer Profile", exact: true }).click();
  await expect(page).toHaveURL(/\/enterprise\/profile$/);
  await expect(page.getByRole("heading", { name: "Fixture Customer A" })).toBeVisible();
  await expect(page.getByText("fixture-a@example.test")).toBeVisible();
  await theme(page, "Dark");
  await capture(page, "profile-dark");
  await theme(page, "Light");
  await capture(page, "profile-light");
  await page
    .getByRole("navigation", { name: "Application" })
    .getByRole("link", { name: "My Overview" })
    .click();
  await page
    .getByRole("article", { name: "Orders metric" })
    .getByRole("link", { name: "My Orders" })
    .click();
  await expect(page.getByRole("link", { name: view + a })).toBeVisible();
  await expect(page.getByRole("table", { name: "Orders" }).getByText("59.97")).toBeVisible();
  await capture(page, "customer-orders-light");
  await theme(page, "Dark");
  await capture(page, "customer-orders-dark");
  const beforeFilters = [...requested];
  await page.getByLabel("Search loaded orders").fill("E2E-A");
  await page.getByLabel("Status of loaded orders").selectOption("DELIVERED");
  await expect(page.getByText(/Showing 1 of 1 loaded orders/)).toBeVisible();
  await capture(page, "loaded-filter");
  expect(beforeFilters).toContain(resources + "/me");
  expect(beforeFilters).toContain(resources + "/orders?limit=50");
  expect(requested).toEqual(beforeFilters);
  await page.getByLabel("Recent order limit").selectOption("25");
  await expect(page.getByText(/Up to 25 recent orders/)).toBeVisible();
  const action = page.getByRole("link", { name: view + a });
  await action.focus();
  await action.press("Enter");
  await expect(page.getByRole("heading", { name: "Order details" })).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Order items" }).getByText("Desk cable organizer"),
  ).toBeVisible();
  const detailRequests = requested.filter((url) => url.startsWith(resources + "/orders/"));
  expect(detailRequests).toHaveLength(1);
  console.log(
    "Completed explorer requests:",
    requested.map((url) => (url === detailRequests[0] ? "/api/v1/resources/orders/{id}" : url)),
  );
  await expect(
    page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "My Orders" }),
  ).toBeVisible();
  await capture(page, "detail-dark");
  await theme(page, "Light");
  await capture(page, "detail-light");
  await page
    .getByRole("table", { name: "Order items" })
    .screenshot({ path: screenshots + "order-items.png" });
  expect(errors).toEqual([]);
});

test("admin and approver see their authorized orders and only navigation commands", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 980 });
  const forbidden: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (/\/api\/v1\/resources\/(products|inventory|warehouses|me)$/.test(url.pathname))
      forbidden.push(url.pathname);
  });
  await login(page, "APPROVER");
  await page.getByRole("main").focus();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search actions and navigation" });
  await palette.getByRole("combobox").fill("scoped orders");
  await palette.getByRole("option", { name: /Open Scoped Orders/ }).click();
  await expect(page.getByRole("heading", { name: "Scoped Orders" })).toBeVisible();
  await expect(page.getByRole("link", { name: view + a })).toBeVisible();
  await expect(page.getByRole("link", { name: view + b })).toHaveCount(0);
  await theme(page, "Dark");
  await capture(page, "approver-orders-dark");
  await logout(page);
  await login(page, "ADMIN", path);
  await expect(page.getByRole("link", { name: view + b })).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Orders" }).getByText("92233720368547758.07"),
  ).toBeVisible();
  await capture(page, "administrator-orders-dark");
  const bPath = (await page.getByRole("link", { name: view + b }).getAttribute("href"))!;
  await login(page, "ADMIN", "/enterprise/profile");
  await expect(page.getByRole("heading", { name: "Operations Overview" })).toBeVisible();
  await navigateInSession(page, "/enterprise/profile");
  await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();
  await logout(page);
  await login(page, "APPROVER", bPath);
  await expect(page.getByRole("alert")).toContainText("Order unavailable");
  expect(forbidden).toEqual([]);
});

test("account switching and refresh enforce order detail boundaries", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 980 });
  await login(page, "CUSTOMER_B", path);
  const link = page.getByRole("link", { name: view + b });
  await expect(link).toBeVisible();
  const bPath = (await link.getAttribute("href"))!;
  await link.click();
  await expect(page.getByText("92233720368547758.07").first()).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(/\/login$/);
  const customer = isolatedSession().accounts.CUSTOMER;
  await page.getByLabel("Email address").fill(customer.email);
  await page.getByRole("textbox", { name: "Password" }).fill(customer.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(new RegExp(bPath + "$"));
  await expect(page.getByRole("alert")).toContainText("Order unavailable");
  await expect(page.getByText("92233720368547758.07")).toHaveCount(0);
  await page.getByRole("link", { name: "Back to orders" }).click();
  await expect(page.getByRole("link", { name: view + a })).toBeVisible();
  await expect(page.getByRole("link", { name: view + b })).toHaveCount(0);
  await logout(page);
  await login(page, "CUSTOMER_B", path);
  await expect(page.getByRole("link", { name: view + b })).toBeVisible();
  await expect(page.getByRole("link", { name: view + a })).toHaveCount(0);
});

test("mobile record cards fit all representative viewport widths", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 850 });
  await login(page, "CUSTOMER");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page
    .getByRole("dialog", { name: "Workspace navigation" })
    .getByRole("link", { name: "My Orders" })
    .click();
  await theme(page, "Dark");
  await expect(page.getByRole("list", { name: "Orders", exact: true })).toBeVisible();
  await capture(page, "customer-orders-mobile");
  await page.getByRole("link", { name: view + a }).click();
  await expect(page.getByRole("list", { name: "Order items" })).toBeVisible();
  await capture(page, "detail-mobile");
  await logout(page);
  await login(page, "ADMIN", path);
  await expect(page.getByRole("link", { name: view + b })).toBeVisible();
  await capture(page, "administrator-orders-mobile");
  for (const width of [375, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
    await expect(page.getByRole("link", { name: view + b })).toBeVisible();
  }
});

test("controlled empty list and detail failure render safe, independent states", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 920 });
  await login(page, "CUSTOMER", path);
  const order = page.getByRole("link", { name: view + a });
  await expect(order).toBeVisible();
  const detail = (await order.getAttribute("href"))!;
  await page.route("**/api/v1/resources/orders?limit=25", (route) => route.fulfill({ json: [] }));
  await page.getByLabel("Recent order limit").selectOption("25");
  await expect(page.getByText("No orders to display")).toBeVisible();
  await capture(page, "empty-orders");
  await page.getByLabel("Recent order limit").selectOption("50");
  await page.route("**" + detail.replace("/enterprise", resources), (route) =>
    route.fulfill({ status: 503, json: { detail: "private error" } }),
  );
  await page.getByRole("link", { name: view + a }).click();
  await expect(page.getByRole("alert")).toContainText("Order details unavailable");
  await expect(page.getByText("private error")).toHaveCount(0);
  await capture(page, "detail-error");
  await page.unroute("**" + detail.replace("/enterprise", resources));
  await page.getByRole("button", { name: "Retry order details" }).click();
  await expect(page.getByRole("heading", { name: "Order items" })).toBeVisible();
});
