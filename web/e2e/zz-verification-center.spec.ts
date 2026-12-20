import { mkdirSync } from "node:fs";
import { expect, test as base, type APIRequestContext, type Page } from "@playwright/test";
import { startIsolatedSession } from "./global-setup.mjs";
import type { isolatedSession as defaultSession } from "./fixtures";

type Session = ReturnType<typeof defaultSession>;
let fixture: Session | undefined;
const test = base.extend<object, { verificationSession: Session }>({
  verificationSession: [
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
  baseURL: async ({ verificationSession }, provide) => provide(verificationSession.baseURL),
});

function session() {
  if (!fixture) throw new Error("The isolated verification fixture is unavailable.");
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
  mkdirSync("test-results/f9.2", { recursive: true });
  await page.screenshot({
    path: `test-results/f9.2/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
}
async function bearer(request: APIRequestContext, role: keyof Session["accounts"]) {
  const response = await request.post("/api/v1/auth/login", { data: session().accounts[role] });
  expect(response.status()).toBe(200);
  return { Authorization: `Bearer ${(await response.json()).access_token}` };
}
async function state(request: APIRequestContext) {
  const result = await request.get(`${session().backendOrigin}/__playwright_resolution_state`);
  expect(result.status()).toBe(200);
  return result.json();
}
async function assignment(request: APIRequestContext, scope: "A" | "AB" | "empty") {
  const result = await request.post(
    `${session().backendOrigin}/__playwright_history_assignment/${scope}`,
    {
      headers: { "X-Fixture-Identity": session().identity },
    },
  );
  expect(result.status()).toBe(204);
}

test("verification center reads actual scoped attempts and remains read only", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const started: string[] = [];
  const completed: string[] = [];
  const external: string[] = [];
  const listCount = () => started.filter((entry) => entry === "GET /api/v1/executions").length;
  const verificationCount = () =>
    started.filter((entry) => entry.includes("/verification/executions/")).length;
  page.on("request", (entry) => {
    const url = new URL(entry.url());
    if (url.origin !== session().baseURL) external.push(url.origin);
    if (url.pathname.startsWith("/api/v1/")) started.push(`${entry.method()} ${url.pathname}`);
  });
  page.on("requestfinished", (entry) => {
    const url = new URL(entry.url());
    if (url.pathname.startsWith("/api/v1/")) completed.push(`${entry.method()} ${url.pathname}`);
  });
  const before = await state(request);
  await login(page, "CUSTOMER", "/verification");
  await expect(page.getByRole("heading", { name: "My Verification Center" })).toBeVisible();
  await expect(page.getByText("No execution selected")).toBeVisible();
  await capture(page, "01-customer-dark");
  await page.getByRole("combobox", { name: "Color theme" }).click();
  await page.getByRole("option", { name: "Light", exact: true }).click();
  await capture(page, "02-customer-light");
  await capture(page, "05-discovery");
  expect(started.filter((path) => path.includes("/verification/executions/"))).toHaveLength(0);
  await expect(page.getByRole("button", { name: /Select execution/ }).first()).toBeVisible({
    timeout: 20_000,
  });
  const discoveryStarted = listCount();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText(/loaded on this page/)).toContainText("3 loaded on this page");
  const pageChangeStarted = listCount() - discoveryStarted;
  expect(pageChangeStarted).toBe(1);
  await page.getByRole("button", { name: "Previous page" }).click();
  await expect(page.getByText(/loaded on this page/)).toContainText("10 loaded on this page");
  const beforeSelection = verificationCount();
  await page
    .getByRole("button", { name: /Select execution/ })
    .first()
    .click();
  await expect(page.getByText("No verification records returned")).toBeVisible();
  const selectionStarted = verificationCount() - beforeSelection;
  expect(selectionStarted).toBe(1);
  await capture(page, "06-selected-scope");
  await capture(page, "14-empty-records");
  const beforeManualRefresh = verificationCount();
  await page.getByRole("button", { name: "Refresh verification", exact: true }).click();
  await expect.poll(verificationCount).toBeGreaterThan(beforeManualRefresh);
  const manualRefreshStarted = verificationCount() - beforeManualRefresh;
  const afterReads = await state(request);
  expect(afterReads).toEqual(before);
  expect(
    started.filter((path) => path.startsWith("POST ") && !path.includes("/auth/login")),
  ).toEqual([]);

  const customer = await bearer(request, "CUSTOMER");
  const approver = await bearer(request, "APPROVER");
  const admin = await bearer(request, "ADMIN");
  const other = await bearer(request, "CUSTOMER_B");
  const submitted = await request.post("/api/v1/executions", {
    headers: customer,
    data: { request: "A damaged product needs replacement on E2E-A-0." },
  });
  expect(submitted.status()).toBe(201);
  const pending = await submitted.json();
  expect(pending.status).toBe("PAUSED_FOR_APPROVAL");
  const approved = await request.post(`/api/v1/approvals/${pending.approval_id}/approve`, {
    headers: approver,
    data: { reason: "Fictional verification workflow" },
  });
  expect(approved.status()).toBe(200);
  expect((await approved.json()).status).toBe("APPROVED");
  const resumed = await request.post(`/api/v1/executions/${pending.execution_id}/resume`, {
    headers: customer,
  });
  expect(resumed.status()).toBe(200);
  expect((await resumed.json()).status).toBe("COMPLETED");
  const afterWorkflow = await state(request);
  expect(afterWorkflow).toMatchObject({
    available: before.available - 1,
    reserved: before.reserved + 1,
    replacements: before.replacements + 1,
    approvals: before.approvals + 1,
    executions: before.executions + 1,
    verification: before.verification + 1,
  });
  const path = `/api/v1/verification/executions/${pending.execution_id}`;
  for (const [headers, expected] of [
    [customer, 200],
    [other, 404],
    [approver, 200],
    [admin, 200],
  ] as const) {
    expect((await request.get(path, { headers })).status()).toBe(expected);
  }
  expect((await request.get(path)).status()).toBe(401);
  const actual = await (await request.get(path, { headers: customer })).json();
  expect(actual.results).toHaveLength(1);
  expect(actual.results[0].status).toBe("VERIFIED");
  expect(actual.results[0].verification_type).toBe("REPLACEMENT");
  await signOut(page);
  await login(page, "CUSTOMER", `/verification?execution=${pending.execution_id}`);
  await expect(page.getByRole("list", { name: "Loaded verification outcomes" })).toContainText(
    "1 verified loaded attempts",
  );
  await capture(page, "07-actual-verified");
  const beforeInspection = started.length;
  await page.getByText("Inspect recorded verification evidence").click();
  expect(started.length).toBe(beforeInspection);
  await capture(page, "08-evidence");
  const beforeFilters = started.length;
  await page.getByLabel("Outcome", { exact: true }).selectOption("FAILED");
  await expect(page.getByText("No matching loaded attempts")).toBeVisible();
  await capture(page, "13-filtering");
  await page.getByLabel("Search loaded attempts").fill("no-such-attempt");
  await capture(page, "15-no-match");
  expect(started.length).toBe(beforeFilters);
  await page.getByLabel("Outcome", { exact: true }).selectOption("");
  await page.getByLabel("Search loaded attempts").fill("");
  const beforeDetail = started.length;
  await page.getByRole("link", { name: "Open execution detail" }).click();
  await expect(page.getByRole("heading", { name: "Execution record", exact: true })).toBeVisible();
  await expect(page.getByRole("status", { name: "Loading independent verification" })).toBeHidden();
  const detailStarted = started.length - beforeDetail;
  const beforeReturn = started.length;
  await page.getByRole("main").getByRole("link", { name: "Verification Center" }).click();
  await expect(page.getByRole("list", { name: "Loaded verification outcomes" })).toContainText(
    "1 verified loaded attempts",
  );
  const returnStarted = started.length - beforeReturn;
  await page.setViewportSize({ width: 375, height: 900 });
  await capture(page, "18-mobile");
  await page.getByText("Inspect recorded verification evidence").click();
  await capture(page, "19-mobile-evidence");
  await page.setViewportSize({ width: 768, height: 900 });
  await capture(page, "20-tablet");
  for (const width of [375, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
  const afterVisualReads = await state(request);
  expect(afterVisualReads).toEqual(afterWorkflow);
  expect(external).toEqual([]);
  const injected = await request.post(
    `${session().backendOrigin}/__playwright_verification_failure/${pending.execution_id}`,
    {
      headers: { "X-Fixture-Identity": session().identity },
    },
  );
  expect(injected.status(), await injected.text()).toBe(200);
  expect((await injected.json()).status).toBe("FAILED");
  const failedResponse = await request.get(path, { headers: await bearer(request, "CUSTOMER") });
  expect(failedResponse.status(), await failedResponse.text()).toBe(200);
  const failedRecords = await failedResponse.json();
  expect(failedRecords.results.map((row: { status: string }) => row.status)).toEqual([
    "VERIFIED",
    "FAILED",
  ]);
  await page.getByRole("button", { name: "Refresh verification", exact: true }).click();
  await expect(page.getByRole("list", { name: "Loaded verification outcomes" })).toContainText(
    "1 failed loaded attempts",
  );
  await capture(page, "09-actual-verifier-failure");
  const afterFixtureMutation = await state(request);
  expect(afterFixtureMutation).toMatchObject({
    ...afterWorkflow,
    verification: afterWorkflow.verification + 1,
  });
  console.log("F9.2 requests", {
    started: started.length,
    completed: completed.length,
    discoveryStarted,
    pageChangeStarted,
    selectionStarted,
    inspectionStarted: 0,
    localFilterStarted: 0,
    detailStarted,
    returnStarted,
    manualRefreshStarted,
    afterFixtureMutation,
    verificationStarted: started.filter((entry) => entry.includes("/verification/executions/"))
      .length,
    verificationCompleted: completed.filter((entry) => entry.includes("/verification/executions/"))
      .length,
  });
});

test("role scope, recorded attempts, controlled outcomes and failures", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const customerB = await bearer(request, "CUSTOMER_B");
  const list = await request.get("/api/v1/executions?limit=100&offset=0", { headers: customerB });
  expect(list.status()).toBe(200);
  const rows = (await list.json()).items as { execution_id: string }[];
  const attempts = await Promise.all(
    rows.map(async (row) => ({
      id: row.execution_id,
      result: await (
        await request.get(`/api/v1/verification/executions/${row.execution_id}`, {
          headers: customerB,
        })
      ).json(),
    })),
  );
  const multiple = attempts.find(({ result }) => result.results.length === 2)!;
  expect(multiple).toBeTruthy();
  const aHeaders = await bearer(request, "CUSTOMER");
  const operator = await bearer(request, "APPROVER");
  const admin = await bearer(request, "ADMIN");
  expect(
    (
      await request.get(`/api/v1/verification/executions/${multiple.id}`, { headers: aHeaders })
    ).status(),
  ).toBe(404);
  expect(
    (
      await request.get(`/api/v1/verification/executions/${multiple.id}`, { headers: operator })
    ).status(),
  ).toBe(404);
  await assignment(request, "AB");
  expect(
    (
      await request.get(`/api/v1/verification/executions/${multiple.id}`, { headers: operator })
    ).status(),
  ).toBe(200);
  expect(
    (
      await request.get(`/api/v1/verification/executions/${multiple.id}`, { headers: admin })
    ).status(),
  ).toBe(200);
  await login(page, "CUSTOMER_B", `/verification?execution=${multiple.id}`);
  await expect(
    page.getByRole("status").filter({ hasText: "2 loaded attempt(s) for this execution" }),
  ).toBeVisible();
  await capture(page, "12-multiple-attempts");
  await capture(page, "10-inconclusive-seeded");
  await signOut(page);
  await login(page, "APPROVER", `/verification?execution=${multiple.id}`);
  await expect(
    page.getByRole("status").filter({ hasText: "2 loaded attempt(s) for this execution" }),
  ).toBeVisible();
  await capture(page, "03-approver");
  await assignment(request, "A");
  await page.getByRole("button", { name: "Refresh verification", exact: true }).click();
  await expect(page.getByText("Verification unavailable")).toBeVisible();
  await capture(page, "17-authorization-loss-actual");
  await signOut(page);
  await login(page, "ADMIN", "/verification");
  await capture(page, "04-administrator");
  await signOut(page);
  await login(page, "ADMIN", `/verification?execution=${multiple.id}`);
  await expect(
    page.getByRole("status").filter({ hasText: "2 loaded attempt(s) for this execution" }),
  ).toBeVisible();
  const real = multiple.result.results[0];
  const path = `**/api/v1/verification/executions/${multiple.id}`;
  const controlled = (changes: Record<string, unknown>) => ({
    execution_id: multiple.id,
    results: [{ ...real, ...changes, execution_id: multiple.id }],
  });
  await page.route(path, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(
        controlled({ status: "FAILED", reason_code: "<script>window.bad=true</script>" }),
      ),
    }),
  );
  await page.getByRole("button", { name: "Refresh verification", exact: true }).click();
  await expect(page.getByRole("list", { name: "Loaded verification outcomes" })).toContainText(
    "1 failed loaded attempts",
  );
  await capture(page, "09-failed-controlled");
  await page.unroute(path);
  await page.route(path, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(controlled({ status: "NOT_APPLICABLE" })),
    }),
  );
  await page.getByRole("button", { name: "Refresh verification", exact: true }).click();
  await expect(page.getByRole("list", { name: "Loaded verification outcomes" })).toContainText(
    "1 not applicable loaded attempts",
  );
  await capture(page, "11-not-applicable-controlled");
  await page.unroute(path);
  await page.route(path, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(
        controlled({
          status: "UNKNOWN",
          attempt_number: null,
          verified_at: "invalid",
          reason_code: "<img src=x onerror=window.bad=true>" + "Untrusted reason ".repeat(100),
        }),
      ),
    }),
  );
  await page.getByRole("button", { name: "Refresh verification", exact: true }).click();
  await expect(page.getByText("Unknown verification outcome")).toBeVisible();
  expect(
    await page.evaluate(() => (window as typeof window & { bad?: boolean }).bad),
  ).toBeUndefined();
  await capture(page, "21-long-untrusted-controlled");
  await capture(page, "22-missing-unknown-controlled");
  await page.unroute(path);
  await page.route(path, (route) => route.fulfill({ status: 503, body: "private" }));
  await page.getByRole("button", { name: "Refresh verification", exact: true }).click();
  await expect(page.getByText("Could not refresh verification")).toBeVisible();
  await capture(page, "16-service-failure-controlled");
  await page.unroute(path);
  await page.route(path, (route) => route.fulfill({ status: 404, body: "concealed" }));
  await page.getByRole("button", { name: "Refresh verification", exact: true }).click();
  await expect(page.getByText("Verification unavailable")).toBeVisible();
  await capture(page, "17-authorization-loss-controlled");
  await page.unroute(path);
});
