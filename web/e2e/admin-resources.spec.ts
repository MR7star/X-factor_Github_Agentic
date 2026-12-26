import type { Page } from "@playwright/test";
import { expect, isolatedSession, navigateInSession, test } from "./fixtures";

const pages = ["products", "inventory", "warehouses"] as const;
const photo = "test-results/f5.2/";
const max = "92233720368547758.07";

async function signIn(page: Page, role: "CUSTOMER" | "APPROVER" | "ADMIN", path = "/") {
  const account = isolatedSession().accounts[role];
  await page.goto(path);
  await page.getByLabel("Email address").fill(account.email);
  await page.getByRole("textbox", { name: "Password" }).fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
}

async function checkRestrictedResource(page: Page, role: "CUSTOMER" | "APPROVER", path: string) {
  await signIn(page, role, path);
  await expect(page).toHaveURL(/\/$/);
  const heading = role === "CUSTOMER" ? "My Overview" : "Approval Overview";
  await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
  await navigateInSession(page, path);
  await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();
}

async function signOut(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
}

async function theme(page: Page, value: "Dark" | "Light") {
  await page.getByRole("combobox", { name: "Color theme" }).click();
  await page.getByRole("option", { name: value, exact: true }).click();
}

function capture(page: Page, name: string) {
  return page.screenshot({ path: photo + name + ".png", fullPage: true, animations: "disabled" });
}

function sidebar(page: Page) {
  return page.getByRole("navigation", { name: "Application" });
}

test("administrator catalog shows exact prices, search, and a keyboard-operable loaded record panel", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        async writeText(value: string) {
          document.documentElement.dataset.copiedResourceId = value;
        },
      },
    });
  });
  const reads: string[] = [];
  const errors: string[] = [];
  page.on("requestfinished", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/v1/resources/")) reads.push(url.pathname);
    if (url.origin !== isolatedSession().baseURL) errors.push(url.origin);
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.setViewportSize({ width: 1440, height: 990 });
  await signIn(page, "ADMIN", "/enterprise/products");
  const table = page.getByRole("table", { name: "Products" });
  await expect(table.getByText(max)).toBeVisible();
  await expect(table.getByText("0.00", { exact: true })).toBeVisible();
  await expect(page.getByText("Showing 4 of 4 loaded products.")).toBeVisible();
  await theme(page, "Dark");
  await capture(page, "products-dark");
  await theme(page, "Light");
  await capture(page, "products-light");
  await page.getByLabel("Search loaded products").fill("organizer");
  await expect(page.getByText("Showing 2 of 4 loaded products.")).toBeVisible();
  await capture(page, "catalog-search");
  const inspect = page.getByRole("button", { name: "Inspect Desk cable organizer", exact: true });
  await inspect.focus();
  await inspect.press("Enter");
  const record = page.getByRole("dialog", { name: "Desk cable organizer" });
  await expect(record).toContainText("19.99");
  await capture(page, "product-inspection");
  const productId = await record.getByText(/^[0-9a-f-]{36}$/).textContent();
  await record.getByRole("button", { name: "Copy product id" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-copied-resource-id", productId!);
  await expect(page.locator('article[role="status"]')).toContainText("product ID copied");
  await page.keyboard.press("Escape");
  await expect(inspect).toBeFocused();
  expect(reads).toEqual(["/api/v1/resources/products"]);
  expect(errors).toEqual([]);
});

test("inventory uses persisted stock buckets and links by stable product and warehouse IDs", async ({
  page,
}) => {
  const reads: string[] = [];
  page.on("requestfinished", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/v1/resources/")) reads.push(url.pathname);
  });
  await page.setViewportSize({ width: 1440, height: 990 });
  await signIn(page, "ADMIN", "/enterprise/inventory");
  const table = page.getByRole("table", { name: "Inventory" });
  const north = table.getByRole("row").filter({ hasText: /Desk cable organizer.*North Receiving/ });
  const south = table
    .getByRole("row")
    .filter({ hasText: /Desk cable organizer.*South Fulfillment/ });
  await expect(north.getByRole("cell", { name: "12", exact: true })).toBeVisible();
  await expect(north.getByRole("cell", { name: "3", exact: true })).toBeVisible();
  await expect(south.getByText("Fully reserved")).toBeVisible();
  await expect(table.getByText("Out of stock")).toBeVisible();
  await theme(page, "Dark");
  await capture(page, "inventory-dark");
  await theme(page, "Light");
  await capture(page, "inventory-light");
  await page.getByLabel("Stock status").selectOption("reserved");
  await expect(page.getByText("Showing 1 of 5 loaded inventory records.")).toBeVisible();
  await south.getByRole("button", { name: /Inspect Desk cable organizer at South/ }).click();
  const record = page.getByRole("dialog");
  await expect(record).toContainText("Reserved quantity");
  await expect(record).toContainText("Fully reserved");
  await capture(page, "inventory-inspection");
  expect(reads).toEqual(["/api/v1/resources/inventory"]);
  await record.getByRole("link", { name: "Find in active products" }).click();
  await expect(page.getByText("Showing 1 of 4 loaded products.")).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Products" }).getByText("Desk cable organizer"),
  ).toBeVisible();
  expect(reads).toEqual(["/api/v1/resources/inventory", "/api/v1/resources/products"]);
  await page.getByRole("button", { name: "Inspect Desk cable organizer", exact: true }).click();
  await page.getByRole("link", { name: "View product inventory" }).click();
  await expect(page.getByText("Showing 2 of 5 loaded inventory records.")).toBeVisible();
  expect(reads).toEqual(["/api/v1/resources/inventory", "/api/v1/resources/products"]);
  console.log("Completed relationship reads:", reads);
  await page.getByRole("button", { name: "Reset stock filters" }).click();
  await page.getByRole("button", { name: /Inspect Archived cable marker/ }).click();
  await page.getByRole("link", { name: "Find in active products" }).click();
  await expect(page.getByText("No matching records")).toBeVisible();
  await expect(page.getByRole("button", { name: "Show all loaded products" })).toBeVisible();
});

test("warehouse inspection links to inventory and desktop collapse preserves the workspace", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 990 });
  await signIn(page, "ADMIN");
  await page.getByRole("main").focus();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search actions and navigation" });
  await palette.getByRole("combobox").fill("warehouses");
  await palette.getByRole("option", { name: /Open Warehouses/ }).click();
  const table = page.getByRole("table", { name: "Warehouses" });
  await expect(table.getByText("North Distribution Campus")).toBeVisible();
  await expect(page.getByText("Showing 2 of 2 loaded warehouses.")).toBeVisible();
  await theme(page, "Dark");
  await capture(page, "warehouses-dark");
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await capture(page, "collapsed-resource");
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await theme(page, "Light");
  await capture(page, "warehouses-light");
  await page.getByRole("button", { name: "Inspect North Receiving" }).click();
  const record = page.getByRole("dialog", { name: "North Receiving" });
  await expect(record).toContainText("North Distribution Campus");
  await capture(page, "warehouse-inspection");
  await record.getByRole("link", { name: "View warehouse inventory" }).click();
  await expect(page.getByText("Showing 3 of 5 loaded inventory records.")).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Inventory" }).getByText("North Receiving"),
  ).toHaveCount(3);
  await capture(page, "related-warehouse-stock");
});

test("leaving the administrator session protects all resource routes and preserves order item reads", async ({
  page,
}) => {
  const protectedReads: string[] = [];
  let operator = true;
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!operator && /\/api\/v1\/resources\/(products|inventory|warehouses)$/.test(url.pathname)) {
      protectedReads.push(url.pathname);
    }
  });
  await signIn(page, "ADMIN", "/enterprise/inventory");
  await expect(
    page.getByRole("button", { name: /Inspect Desk cable organizer at North/ }),
  ).toBeVisible();
  await signOut(page);
  operator = false;
  for (const role of ["CUSTOMER", "APPROVER"] as const) {
    await checkRestrictedResource(page, role, "/enterprise/products");
    await expect(page.getByText("Desk cable organizer")).toHaveCount(0);
    for (const resource of ["Products", "Inventory", "Warehouses"]) {
      await expect(sidebar(page).getByRole("link", { name: resource, exact: true })).toHaveCount(0);
    }
    await page.getByRole("main").focus();
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: "Search actions and navigation" });
    await expect(
      palette.getByRole("option", { name: /Open (Products|Inventory|Warehouses)/ }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    if (role === "CUSTOMER") await capture(page, "unauthorized-resource");
    await sidebar(page)
      .getByRole("link", { name: role === "CUSTOMER" ? "My Orders" : "Scoped Orders" })
      .click();
    await page.getByRole("link", { name: "View details for E2E-A-0" }).click();
    await expect(
      page.getByRole("table", { name: "Order items" }).getByText("Desk cable organizer"),
    ).toBeVisible();
    await expect(page.getByRole("table", { name: "Order items" }).getByText("19.99")).toBeVisible();
    await signOut(page);
    for (const resource of ["inventory", "warehouses"]) {
      await checkRestrictedResource(page, role, "/enterprise/" + resource);
      await signOut(page);
    }
  }
  expect(protectedReads).toEqual([]);
});

test("an expired administrator session drops the protected inventory view", async ({ page }) => {
  const login = page.waitForResponse((response) => response.url().endsWith("/api/v1/auth/login"));
  await signIn(page, "ADMIN", "/enterprise/inventory");
  const { expires_at } = await (await login).json();
  await expect(page.getByText("Showing 5 of 5 loaded inventory records.")).toBeVisible();
  await page.clock.setSystemTime(new Date(Date.parse(expires_at) + 1000));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText("North Receiving")).toHaveCount(0);
});

test("mobile explorers and inspection panels fit the representative widths", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 850 });
  await signIn(page, "ADMIN", "/enterprise/products");
  const labels = ["Products", "Inventory", "Warehouses"] as const;
  for (const [index, label] of labels.entries()) {
    if (index > 0) {
      await page.getByRole("button", { name: "Open navigation" }).click();
      await page
        .getByRole("dialog", { name: "Workspace navigation" })
        .getByRole("link", { name: label, exact: true })
        .click();
    }
    await expect(page.getByRole("list", { name: label, exact: true })).toBeVisible();
    await capture(page, pages[index] + "-mobile");
    for (const width of [375, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await expect(page.getByRole("button", { name: /^Inspect / }).first()).toBeVisible();
    }
    await page.setViewportSize({ width: 375, height: 850 });
  }
  await page.getByRole("button", { name: "Inspect North Receiving" }).click();
  const panel = page.getByRole("dialog", { name: "North Receiving" });
  await expect(panel).toBeVisible();
  const box = await panel.boundingBox();
  expect(box?.width).toBeLessThan(375);
  await page.keyboard.press("Escape");
});

test("successful empty products and independent warehouse failure render distinct states", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 990 });
  await page.route("**/api/v1/resources/products", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/v1/resources/warehouses", (route) =>
    route.fulfill({ status: 503, json: { detail: "private warehouse error" } }),
  );
  await signIn(page, "ADMIN", "/enterprise/products");
  await expect(page.getByText("No records to display")).toBeVisible();
  await capture(page, "empty-resources");
  await sidebar(page).getByRole("link", { name: "Warehouses", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Warehouses unavailable");
  await expect(page.getByText("private warehouse error")).toHaveCount(0);
  await expect(page.getByText("No records to display")).toHaveCount(0);
  await capture(page, "warehouse-error");
  await page.unroute("**/api/v1/resources/warehouses");
  await page.getByRole("button", { name: "Retry warehouses" }).click();
  await expect(
    page.getByRole("table", { name: "Warehouses" }).getByText("North Receiving"),
  ).toBeVisible();
});
