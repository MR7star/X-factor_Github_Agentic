import type { Page } from "@playwright/test";
import { expect, isolatedSession, test } from "./fixtures";

type Account = keyof ReturnType<typeof isolatedSession>["accounts"];
const max = "92233720368547758.07";
const paymentA = "e2e-payment-A-0";
const paymentB = "e2e-payment-B-1";
const refundA = "e2e-refund-A-0-2";
const refundB = "e2e-refund-B-1-3";
const sidebar = (page: Page) => page.getByRole("navigation", { name: "Application" });
const content = (page: Page) => page.getByRole("main");

async function signIn(page: Page, account: Account, path = "/") {
  const { email, password } = isolatedSession().accounts[account];
  await page.goto(path);
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("textbox", { name: "Password" }).fill(password);
  await page.getByRole("textbox", { name: "Password" }).press("Enter");
}

async function signOut(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
}

async function capture(page: Page, key: string) {
  await page.screenshot({
    path: `test-results/f5.3/${key}.png`,
    fullPage: true,
    animations: "disabled",
  });
}

async function theme(page: Page, name: "Dark" | "Light") {
  await page.getByRole("combobox", { name: "Color theme" }).click();
  await page.getByRole("option", { name, exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", name.toLowerCase());
}

test("customer dashboard and order links use scoped financial data, exact prices, and loaded-record inspection", async ({
  page,
}) => {
  const reads: string[] = [];
  const unexpected: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== isolatedSession().baseURL) unexpected.push(url.origin);
    if (url.pathname.startsWith("/api/v1/resources/")) {
      if (request.method() !== "GET" || /\/(products|warehouses|inventory)$/.test(url.pathname)) {
        unexpected.push(`${request.method()} ${url.pathname}`);
      }
    }
  });
  page.on("requestfinished", (request) => {
    const { pathname, search } = new URL(request.url());
    if (/\/api\/v1\/resources\/(payments|refunds)(\/|$)/.test(pathname))
      reads.push(pathname + search);
  });
  page.on("pageerror", (error) => unexpected.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") unexpected.push(message.text());
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => {
          document.documentElement.dataset.copiedFinancialId = text;
        },
      },
    });
  });
  await page.setViewportSize({ width: 1440, height: 990 });
  await signIn(page, "CUSTOMER");
  const paymentMetric = page.getByRole("article", { name: "Payments metric" });
  const refundMetric = page.getByRole("article", { name: "Refunds metric" });
  await expect(paymentMetric).toContainText("1");
  await expect(refundMetric).toContainText("2");
  await expect(refundMetric.getByRole("link", { name: "My Refunds" })).toHaveAttribute(
    "href",
    "/enterprise/refunds",
  );
  expect(reads).toEqual([]);
  await paymentMetric.getByRole("link", { name: "My Payments" }).click();
  const payments = page.getByRole("table", { name: "My Payments" });
  await expect(payments.getByText("19.99", { exact: true })).toBeVisible();
  await expect(payments.getByText("Partially refunded", { exact: true })).toBeVisible();
  await expect(payments.getByText(paymentB)).toHaveCount(0);
  await theme(page, "Dark");
  await capture(page, "customer-payments-dark");
  await theme(page, "Light");
  await capture(page, "customer-payments-light");
  const inspect = page.getByRole("button", { name: `Inspect ${paymentA}` });
  await inspect.focus();
  await inspect.press("Enter");
  const paymentSheet = page.getByRole("dialog", { name: paymentA });
  await expect(paymentSheet.getByText(/from the loaded list/)).toBeVisible();
  await capture(page, "payment-inspection");
  const uuid = await paymentSheet
    .getByText(/^[0-9a-f-]{36}$/)
    .first()
    .textContent();
  await paymentSheet.getByRole("button", { name: "Copy payment id" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-copied-financial-id", uuid!);
  await expect(page.locator('article[role="status"]')).toContainText("payment ID copied");
  await page.keyboard.press("Escape");
  await expect(inspect).toBeFocused();
  await inspect.press("Enter");
  await paymentSheet.getByRole("link", { name: "View related order" }).click();
  await expect(page.getByRole("heading", { name: "Order details" })).toBeVisible();
  await expect(page.getByText("59.97", { exact: true }).first()).toBeVisible();
  await capture(page, "related-order");
  await page.getByRole("link", { name: "View related refunds" }).click();
  await expect(page.getByText("Showing 2 of 2 loaded refunds.")).toBeVisible();
  await expect(page.getByText(/selected order/)).toBeVisible();
  await page.getByRole("button", { name: "Reset filters" }).click();
  const refunds = page.getByRole("table", { name: "My Refunds" });
  await expect(refunds.getByText("0.01", { exact: true })).toBeVisible();
  await expect(refunds.getByText("0.10", { exact: true })).toBeVisible();
  await expect(refunds.getByText(refundB)).toHaveCount(0);
  await theme(page, "Dark");
  await capture(page, "customer-refunds-dark");
  await theme(page, "Light");
  await capture(page, "customer-refunds-light");
  await page.getByLabel("Refund status").selectOption("PROCESSED");
  await page.getByLabel("Search loaded refunds").fill("REFUND-A-0");
  await expect(page.getByText("Showing 1 of 2 loaded refunds.")).toBeVisible();
  await capture(page, "refund-filter");
  await refunds.getByRole("button", { name: `Inspect ${refundA}` }).click();
  const refundSheet = page.getByRole("dialog", { name: refundA });
  await expect(refundSheet.getByText("Returned accessory")).toBeVisible();
  await capture(page, "refund-inspection");
  await refundSheet.getByRole("link", { name: "Find related payment" }).click();
  await expect(page.getByText("Showing 1 of 1 loaded payments.")).toBeVisible();
  await expect(page.getByText(/selected payment/)).toBeVisible();
  await capture(page, "related-payment");
  expect(reads).toEqual(["/api/v1/resources/payments", "/api/v1/resources/refunds"]);
  expect(unexpected).toEqual([]);
});

test("approver commands, route breadcrumbs, and records resolve only within assigned scope", async ({
  page,
}) => {
  const globalReads: string[] = [];
  page.on("request", (request) => {
    if (
      /\/api\/v1\/resources\/(products|inventory|warehouses)$/.test(new URL(request.url()).pathname)
    )
      globalReads.push(request.url());
  });
  await page.setViewportSize({ width: 1440, height: 990 });
  await signIn(page, "APPROVER", "/enterprise/payments");
  await expect(page.getByRole("heading", { name: "Scoped Payments" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(
    "Scoped Payments",
  );
  await expect(sidebar(page).getByRole("link", { name: "Scoped Payments" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(content(page).getByText("Showing 1 of 1 loaded payments.")).toBeVisible();
  await expect(content(page).getByText(paymentB)).toHaveCount(0);
  await capture(page, "approver-payments");
  await content(page).focus();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search actions and navigation" });
  await palette.getByRole("combobox").fill(paymentA);
  await expect(palette.getByText("No matching commands")).toBeVisible();
  await palette.getByRole("combobox").fill("scoped refunds");
  await palette.getByRole("option", { name: /Open Scoped Refunds/ }).click();
  await expect(content(page).getByText("Showing 2 of 2 loaded refunds.")).toBeVisible();
  await expect(content(page).getByText(refundB)).toHaveCount(0);
  await capture(page, "approver-refunds");
  expect(globalReads).toEqual([]);
});

test("administrator reads global exact amounts and filters two refunds for one payment", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 990 });
  await signIn(page, "ADMIN", "/enterprise/payments");
  const payments = page.getByRole("table", { name: "Payments" });
  await expect(page.getByText("Showing 3 of 3 loaded payments.")).toBeVisible();
  await expect(payments.getByText(max)).toBeVisible();
  await expect(payments.getByText("0.20", { exact: true })).toBeVisible();
  await capture(page, "admin-payments");
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(payments).toBeVisible();
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await sidebar(page).getByRole("link", { name: "Refunds", exact: true }).click();
  const refunds = page.getByRole("table", { name: "Refunds" });
  await expect(page.getByText("Showing 4 of 4 loaded refunds.")).toBeVisible();
  await expect(refunds.getByText(max)).toBeVisible();
  await expect(refunds.getByText("Failed", { exact: true })).toBeVisible();
  await capture(page, "admin-refunds");
  await sidebar(page).getByRole("link", { name: "Payments", exact: true }).click();
  await payments.getByRole("button", { name: `Inspect ${paymentB}` }).click();
  await page.getByRole("dialog").getByRole("link", { name: "View related refunds" }).click();
  await expect(page.getByText("Showing 2 of 4 loaded refunds.")).toBeVisible();
  await expect(refunds.getByText(refundA)).toHaveCount(0);
  await expect(refunds.getByText(refundB)).toBeVisible();
});

test("financial views switch isolation between customers, from customer to approver, and from administrator to both roles", async ({
  page,
}) => {
  for (const [account, own, other, count] of [
    ["CUSTOMER", refundA, refundB, 2],
    ["CUSTOMER_B", refundB, refundA, 2],
    ["APPROVER", refundA, refundB, 2],
    ["ADMIN", refundB, undefined, 4],
    ["CUSTOMER", refundA, refundB, 2],
    ["ADMIN", refundA, undefined, 4],
    ["APPROVER", refundA, refundB, 2],
  ] as const) {
    await signIn(page, account, "/enterprise/refunds");
    await expect(page.getByText(`Showing ${count} of ${count} loaded refunds.`)).toBeVisible();
    const table = page.getByRole("table");
    await expect(table.getByText(own)).toBeVisible();
    if (other) await expect(content(page).getByText(other)).toHaveCount(0);
    await signOut(page);
    await expect(page.getByText(own)).toHaveCount(0);
  }
});

test("unassigned approver receives true empty lists and an unrelated financial outage can be retried", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 990 });
  await signIn(page, "APPROVER_EMPTY", "/enterprise/refunds");
  await expect(page.getByText("Showing 0 of 0 loaded refunds.")).toBeVisible();
  await expect(page.getByText("No records to display")).toBeVisible();
  await capture(page, "empty-refunds");
  await page.route("**/api/v1/resources/payments", (route) =>
    route.fulfill({ status: 503, json: { detail: "internal financial diagnostics" } }),
  );
  await sidebar(page).getByRole("link", { name: "Scoped Payments" }).click();
  await expect(page.getByRole("alert")).toContainText("Scoped Payments unavailable");
  await expect(page.getByText("internal financial diagnostics")).toHaveCount(0);
  await expect(page.getByText("No records to display")).toHaveCount(0);
  await capture(page, "financial-error");
  await page.unroute("**/api/v1/resources/payments");
  await page.getByRole("button", { name: "Retry payments" }).click();
  await expect(page.getByText("Showing 0 of 0 loaded payments.")).toBeVisible();
  await expect(page.getByText("No records to display")).toBeVisible();
});

test("denied refresh hides cached rows and filtered options, then expiry clears the financial route", async ({
  page,
}) => {
  const login = page.waitForResponse((response) => response.url().endsWith("/api/v1/auth/login"));
  await signIn(page, "ADMIN", "/enterprise/refunds");
  const { expires_at } = await (await login).json();
  await expect(page.getByRole("table").getByText(refundB)).toBeVisible();
  let status = 403;
  await page.route("**/api/v1/resources/refunds", (route) =>
    route.fulfill({ status, json: { detail: "Controlled financial access response" } }),
  );
  await page.getByRole("button", { name: "Refresh refunds" }).click();
  await expect(page.getByRole("alert")).toContainText("Records are hidden");
  await expect(content(page).getByText(refundB)).toHaveCount(0);
  await expect(page.getByLabel("Refund status")).toHaveCount(0);
  status = 503;
  const unavailable = page.waitForResponse(
    (response) => response.url().endsWith("/api/v1/resources/refunds") && response.status() === 503,
  );
  const retry = page.getByRole("button", { name: "Retry refunds" });
  await retry.click();
  await unavailable;
  await expect(retry).toBeEnabled();
  await expect(page.getByRole("alert")).toContainText("Records are hidden");
  await expect(content(page).getByText(refundB)).toHaveCount(0);
  await page.unroute("**/api/v1/resources/refunds");
  await retry.click();
  await expect(page.getByRole("table").getByText(refundB)).toBeVisible();
  await page.clock.setSystemTime(new Date(Date.parse(expires_at) + 1000));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText(refundB)).toHaveCount(0);
});

test("customer and administrator financial cards fit representative widths and preserve exact amounts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 850 });
  await signIn(page, "CUSTOMER", "/enterprise/payments");
  await expect(
    page.getByRole("list", { name: "My Payments" }).getByText("19.99", { exact: true }),
  ).toBeVisible();
  await capture(page, "customer-payments-mobile");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page
    .getByRole("dialog", { name: "Workspace navigation" })
    .getByRole("link", { name: "My Refunds" })
    .click();
  await expect(
    page.getByRole("list", { name: "My Refunds" }).getByText("0.01", { exact: true }),
  ).toBeVisible();
  await capture(page, "customer-refunds-mobile");
  await signOut(page);
  await signIn(page, "ADMIN", "/enterprise/payments");
  await expect(page.getByRole("list", { name: "Payments" }).getByText(max)).toBeVisible();
  await capture(page, "admin-finance-mobile");
  for (const label of ["Payments", "Refunds"]) {
    for (const width of [375, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 880 });
      const records = page.getByRole(width < 1024 ? "list" : "table", { name: label, exact: true });
      await expect(records.getByText(max)).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
    }
    if (label === "Payments")
      await sidebar(page).getByRole("link", { name: "Refunds", exact: true }).click();
  }
  await page.setViewportSize({ width: 375, height: 850 });
  await page.getByRole("button", { name: `Inspect ${refundB}` }).click();
  const panel = page.getByRole("dialog", { name: refundB });
  await expect(panel.getByText(max)).toBeVisible();
  expect((await panel.boundingBox())?.width).toBeLessThan(375);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
});
