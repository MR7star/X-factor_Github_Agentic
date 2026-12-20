import { mkdirSync } from "node:fs";
import { expect, test as base, type APIRequestContext, type Page } from "@playwright/test";
import { startIsolatedSession } from "./global-setup.mjs";
import type { isolatedSession as defaultSession } from "./fixtures";

type Session = ReturnType<typeof defaultSession>;
let fixture: Session | undefined;
const test = base.extend<object, { historySession: Session }>({
  historySession: [
    // Playwright requires object destructuring for fixtures without dependencies.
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
  baseURL: async ({ historySession }, provide) => provide(historySession.baseURL),
});

function session() {
  if (!fixture) throw new Error("Isolated history fixture is unavailable.");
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
  mkdirSync("test-results/f9.1", { recursive: true });
  await page.screenshot({
    path: `test-results/f9.1/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
}

async function token(request: APIRequestContext, role: keyof Session["accounts"]) {
  const result = await request.post("/api/v1/auth/login", { data: session().accounts[role] });
  expect(result.status()).toBe(200);
  return { Authorization: `Bearer ${(await result.json()).access_token}` };
}

async function state(request: APIRequestContext) {
  const response = await request.get(`${session().backendOrigin}/__playwright_resolution_state`);
  expect(response.status()).toBe(200);
  return response.json();
}

async function assignment(request: APIRequestContext, scope: "A" | "B" | "AB" | "empty") {
  const response = await request.post(
    `${session().backendOrigin}/__playwright_history_assignment/${scope}`,
    {
      headers: { "X-Fixture-Identity": session().identity },
    },
  );
  expect(response.status()).toBe(204);
}

test("history is scoped, read only, paged, responsive and integrated with real lifecycle", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const outside: string[] = [];
  const reads: string[] = [];
  const completedReads: string[] = [];
  const detailReads: string[] = [];
  const writes: string[] = [];
  page.on("request", (entry) => {
    const url = new URL(entry.url());
    if (url.origin !== session().baseURL) outside.push(url.origin);
    if (url.pathname === "/api/v1/executions") {
      if (entry.method() === "GET") reads.push(url.search);
      else writes.push(entry.method());
    }
    if (/^\/api\/v1\/executions\/[0-9a-f-]{36}$/.test(url.pathname) && entry.method() === "GET") {
      detailReads.push(url.pathname);
    }
  });
  page.on("requestfinished", (entry) => {
    const url = new URL(entry.url());
    if (url.pathname === "/api/v1/executions" && entry.method() === "GET") {
      completedReads.push(url.search);
    }
  });
  const before = await state(request);
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, "CUSTOMER", "/requests");
  await expect(page.getByRole("heading", { name: "My Execution History" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "13 in scope" }).first()).toBeVisible();
  const openingReads = reads.length;
  await capture(page, "01-customer-dark");
  await page.getByRole("combobox", { name: "Color theme" }).click();
  await page.getByRole("option", { name: "Light", exact: true }).click();
  await capture(page, "02-customer-light");
  await capture(page, "05-loaded-summary");
  const readsBeforeFilter = reads.length;
  await page.getByLabel("Search loaded executions").fill("HISTORY A");
  await expect(page.getByRole("status").filter({ hasText: "displayed" })).toBeVisible();
  await capture(page, "06-search");
  await page.getByLabel("Search loaded executions").fill("");
  await page.getByLabel("Execution status").selectOption("FAILED");
  await capture(page, "07-status-filter");
  await page.getByRole("button", { name: "Reset filters" }).click();
  await page.getByLabel("Created on (UTC)").fill("2001-01-01");
  await capture(page, "08-utc-date-filter");
  expect(reads.length).toBe(readsBeforeFilter);
  const loadedFilterReads = reads.length - readsBeforeFilter;
  await page.getByRole("button", { name: "Reset filters" }).click();
  await page.getByLabel("Search loaded executions").fill("cannot-match-this-loaded-page");
  await expect(page.getByText("No matching loaded executions")).toBeVisible();
  await capture(page, "10-no-matches");
  await page.getByRole("button", { name: "Reset filters" }).click();
  const firstCount = reads.length;
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Records 11–13" })).toBeVisible();
  expect(reads.length).toBe(firstCount + 1);
  const nextPageReads = reads.length - firstCount;
  await page.getByRole("button", { name: "Previous page" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Records 1–10" })).toBeVisible();
  await page.getByLabel("Search loaded executions").fill("History A completed");
  await expect(page.getByRole("status").filter({ hasText: "1 displayed" })).toBeVisible();
  await capture(page, "14-long-untrusted-request");
  expect(
    await page.evaluate(
      () => (window as typeof window & { historyFixtureExecuted?: boolean }).historyFixtureExecuted,
    ),
  ).toBeUndefined();
  const completedId = await page
    .getByRole("table")
    .getByRole("link", { name: /View execution/ })
    .first()
    .textContent();
  await page
    .getByRole("table")
    .getByRole("link", { name: /View execution/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { name: "Execution record", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Submitted request" })).toBeVisible();
  await expect(page.getByText(/History A completed/).first()).toBeVisible();
  await expect(page.getByRole("status", { name: "Loading recorded activity" })).toBeHidden();
  await expect(page.getByRole("status", { name: "Loading independent verification" })).toBeHidden();
  await capture(page, "15-completed-detail");
  const firstDetailReads = detailReads.length;
  const beforeReturn = reads.length;
  await page.getByRole("link", { name: "My Execution History" }).last().click();
  await expect(page.getByLabel("Search loaded executions")).toBeVisible();
  const returnReads = reads.length;
  const beforeRefresh = reads.length;
  await page.getByRole("button", { name: "Refresh history" }).click();
  await expect.poll(() => reads.length).toBe(beforeRefresh + 1);
  await expect.poll(() => completedReads.length).toBe(reads.length);
  const manualRefreshReads = reads.length - beforeRefresh;
  await page.getByLabel("Search loaded executions").fill("");
  await page.setViewportSize({ width: 375, height: 820 });
  await capture(page, "17-mobile");
  await page.setViewportSize({ width: 768, height: 900 });
  await capture(page, "18-tablet");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await capture(page, "19-collapsed");
  for (const width of [375, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
  await signOut(page);
  await login(page, "CUSTOMER_B", "/requests");
  await expect(page.getByRole("status").filter({ hasText: "3 in scope" }).first()).toBeVisible();
  await expect(page.getByText("History B private record").first()).toBeVisible();
  expect(page.getByText("History A completed")).toHaveCount(0);
  await signOut(page);
  await login(page, "APPROVER", "/executions");
  await expect(page.getByRole("heading", { name: "Scoped Execution History" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "13 in scope" }).first()).toBeVisible();
  await capture(page, "03-approver");
  const approverHeaders = await token(request, "APPROVER");
  const adminHeaders = await token(request, "ADMIN");
  const customerHeaders = await token(request, "CUSTOMER");
  const aList = await request.get("/api/v1/executions?limit=100&offset=0", {
    headers: approverHeaders,
  });
  expect(aList.status()).toBe(200);
  expect((await aList.json()).total).toBe(13);
  const bList = await request.get("/api/v1/executions?limit=100&offset=0", {
    headers: await token(request, "CUSTOMER_B"),
  });
  expect((await bList.json()).total).toBe(3);
  const adminList = await request.get("/api/v1/executions?limit=100&offset=0", {
    headers: adminHeaders,
  });
  expect((await adminList.json()).total).toBe(16);
  const bId = (await bList.json()).items[0].execution_id;
  expect(
    (await request.get(`/api/v1/executions/${bId}`, { headers: approverHeaders })).status(),
  ).toBe(404);
  await assignment(request, "AB");
  await page.getByRole("button", { name: "Refresh history" }).click();
  await expect(page.getByRole("status").filter({ hasText: "16 in scope" }).first()).toBeVisible();
  await assignment(request, "B");
  await page.getByRole("button", { name: "Refresh history" }).click();
  await expect(page.getByRole("status").filter({ hasText: "3 in scope" }).first()).toBeVisible();
  expect(page.getByText("History A completed")).toHaveCount(0);
  await assignment(request, "empty");
  await page.getByRole("button", { name: "Refresh history" }).click();
  await expect(page.getByText("No executions yet")).toBeVisible();
  await capture(page, "09-empty-history");
  await assignment(request, "A");
  await page.getByRole("button", { name: "Refresh history" }).click();
  await expect(page.getByRole("status").filter({ hasText: "13 in scope" }).first()).toBeVisible();
  await signOut(page);
  await login(page, "APPROVER_EMPTY", "/executions");
  await expect(page.getByText("No executions yet")).toBeVisible();
  await signOut(page);
  await login(page, "ADMIN", "/executions");
  await expect(page.getByRole("heading", { name: "Execution History", exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "16 in scope" }).first()).toBeVisible();
  await capture(page, "04-admin");
  const noAuth = await request.get("/api/v1/executions");
  expect(noAuth.status()).toBe(401);
  const afterReads = await state(request);
  expect(afterReads).toEqual(before);
  expect(writes).toEqual([]);
  expect(outside).toEqual([]);
  expect(completedId).toBeTruthy();
  expect(customerHeaders.Authorization).toMatch(/^Bearer /);
  const workflowCustomerHeaders = await token(request, "CUSTOMER");
  const workflowApproverHeaders = await token(request, "APPROVER");
  const submitted = await request.post("/api/v1/executions", {
    headers: workflowCustomerHeaders,
    data: { request: "A damaged product needs replacement on E2E-A-0." },
  });
  expect(submitted.status()).toBe(201);
  const pending = await submitted.json();
  expect(pending.status).toBe("PAUSED_FOR_APPROVAL");
  const approved = await request.post(`/api/v1/approvals/${pending.approval_id}/approve`, {
    headers: workflowApproverHeaders,
    data: { reason: "Fictional browser workflow" },
  });
  expect(approved.status()).toBe(200);
  expect((await approved.json()).status).toBe("APPROVED");
  const resumed = await request.post(`/api/v1/executions/${pending.execution_id}/resume`, {
    headers: workflowCustomerHeaders,
  });
  expect(resumed.status()).toBe(200);
  expect((await resumed.json()).status).toBe("COMPLETED");
  const afterWorkflow = await state(request);
  expect(afterWorkflow.executions).toBe(before.executions + 1);
  expect(afterWorkflow.approvals).toBe(before.approvals + 1);
  expect(afterWorkflow.replacements).toBe(before.replacements + 1);
  expect(afterWorkflow.verification).toBe(before.verification + 1);
  await signOut(page);
  await login(page, "CUSTOMER", "/requests");
  await expect(page.getByRole("status").filter({ hasText: "14 in scope" }).first()).toBeVisible();
  const completedLink = page.getByRole("link", { name: new RegExp(pending.execution_id) }).first();
  await expect(completedLink).toBeVisible();
  await completedLink.click();
  await expect(page.getByText(/The server reports that this execution completed/)).toBeVisible();
  await expect(page.getByText("Verified", { exact: true }).first()).toBeVisible();
  console.log("F9.1 request measurements", {
    openingHistoryStarted: openingReads,
    loadedSearchStatusDateStarted: loadedFilterReads,
    nextPageStarted: nextPageReads,
    firstDetailStarted: firstDetailReads,
    returnHistoryStarted: returnReads - beforeReturn,
    manualRefreshStarted: manualRefreshReads,
    historyStarted: reads.length,
    historyCompleted: completedReads.length,
    detailStarted: detailReads.length,
    historyMutationMethods: writes,
  });
});

test("history handles loading, service failure, authorization loss and unknown status", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const scopedTotal = (await state(request)).executions;
  let release!: () => void;
  await page.route("**/api/v1/executions?*", async (route) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    await route.continue();
  });
  await login(page, "ADMIN", "/executions");
  await expect(page.getByRole("status", { name: "Loading execution history" })).toBeVisible();
  await capture(page, "11-loading");
  const loaded = page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/executions?") && response.request().method() === "GET",
  );
  release();
  await loaded;
  await page.unroute("**/api/v1/executions?*");
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: `${scopedTotal} in scope` })
      .first(),
  ).toBeVisible();
  await page.route("**/api/v1/executions?*", (route) =>
    route.fulfill({ status: 503, body: "hidden" }),
  );
  await page.getByRole("button", { name: "Refresh history" }).click();
  await expect(page.getByText("Could not refresh execution history")).toBeVisible();
  await capture(page, "12-service-failure");
  await page.unroute("**/api/v1/executions?*");
  await page.route("**/api/v1/executions?*", (route) =>
    route.fulfill({ status: 403, body: "hidden" }),
  );
  await page.getByRole("button", { name: "Refresh history" }).click();
  await expect(page.getByText("Execution history unavailable")).toBeVisible();
  await capture(page, "13-authorization-loss");
  await page.unroute("**/api/v1/executions?*");
  await signOut(page);
  await login(page, "CUSTOMER", "/requests");
  const customerHeaders = await token(request, "CUSTOMER");
  const existing = await request.get("/api/v1/executions?limit=10&offset=0", {
    headers: customerHeaders,
  });
  expect(existing.status()).toBe(200);
  const customerTotal = (await existing.json()).total as number;
  const submitted = await request.post("/api/v1/executions", {
    headers: customerHeaders,
    data: { request: "A damaged product needs replacement on E2E-A-0." },
  });
  expect(submitted.status()).toBe(201);
  const row = await submitted.json();
  await page.getByRole("button", { name: "Refresh history" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: `${customerTotal + 1} in scope` })
      .first(),
  ).toBeVisible();
  await page
    .getByRole("link", { name: new RegExp(row.execution_id) })
    .first()
    .click();
  await expect(page.getByRole("heading", { name: "Execution record", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Submitted request" })).toBeVisible();
  await expect(page.getByText("A damaged product needs replacement on E2E-A-0.")).toBeVisible();
  await capture(page, "16-paused-detail");
  const fake = { ...row, status: "UNKNOWN_NEW_STATUS", created_at: null, updated_at: null };
  await page.route("**/api/v1/executions?*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items: [fake], limit: 10, offset: 0, total: 1 }),
    }),
  );
  await page.getByRole("link", { name: "My Execution History" }).last().click();
  await page.getByRole("button", { name: "Refresh history" }).click();
  await expect(page.getByText("Unknown status (UNKNOWN_NEW_STATUS)").first()).toBeVisible();
  await capture(page, "20-unknown-status-missing-date");
});
