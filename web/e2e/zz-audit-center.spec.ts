import { mkdirSync } from "node:fs";
import { expect, test as base, type APIRequestContext, type Page } from "@playwright/test";
import { startIsolatedSession } from "./global-setup.mjs";
import type { isolatedSession as defaultSession } from "./fixtures";

type Session = ReturnType<typeof defaultSession>;
let fixture: Session | undefined;
const test = base.extend<object, { auditSession: Session }>({
  auditSession: [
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
  baseURL: async ({ auditSession }, provide) => provide(auditSession.baseURL),
});

function session() {
  if (!fixture) throw new Error("The isolated audit fixture is unavailable.");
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
async function bearer(request: APIRequestContext, role: keyof Session["accounts"]) {
  const response = await request.post("/api/v1/auth/login", { data: session().accounts[role] });
  expect(response.status()).toBe(200);
  return { Authorization: `Bearer ${(await response.json()).access_token}` };
}
async function state(request: APIRequestContext) {
  const response = await request.get(`${session().backendOrigin}/__playwright_resolution_state`);
  expect(response.status()).toBe(200);
  return response.json();
}
async function capture(page: Page, name: string) {
  mkdirSync("test-results/f9.3", { recursive: true });
  await page.screenshot({
    path: `test-results/f9.3/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
}

test("audit center reads real ordered records with role scope and no N+1 calls", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const started: string[] = [];
  const external: string[] = [];
  page.on("request", (entry) => {
    const url = new URL(entry.url());
    if (url.origin !== session().baseURL) external.push(url.origin);
    if (url.pathname.startsWith("/api/v1/")) started.push(`${entry.method()} ${url.pathname}`);
  });
  const before = await state(request);
  const customer = await bearer(request, "CUSTOMER");
  const approver = await bearer(request, "APPROVER");
  const admin = await bearer(request, "ADMIN");
  const other = await bearer(request, "CUSTOMER_B");
  await login(page, "CUSTOMER", "/audit");
  await expect(page.getByText("No execution selected")).toBeVisible();
  expect(started.filter((entry) => entry.includes("/audit/executions/"))).toHaveLength(0);
  // Finish the initial scoped read before the fixture starts writing a workflow.
  await expect(page.getByText(/loaded on this page/)).toBeVisible();
  const submitted = await request.post("/api/v1/executions", {
    headers: customer,
    data: { request: "A damaged product needs replacement on E2E-A-0." },
  });
  expect(submitted.status()).toBe(201);
  const pending = await submitted.json();
  expect(pending.status).toBe("PAUSED_FOR_APPROVAL");
  const approved = await request.post(`/api/v1/approvals/${pending.approval_id}/approve`, {
    headers: approver,
    data: { reason: "Fictional audit workflow" },
  });
  expect(approved.status()).toBe(200);
  const resumed = await request.post(`/api/v1/executions/${pending.execution_id}/resume`, {
    headers: customer,
  });
  expect(resumed.status()).toBe(200);
  const afterWorkflow = await state(request);
  expect(afterWorkflow).toMatchObject({
    available: before.available - 1,
    reserved: before.reserved + 1,
    replacements: before.replacements + 1,
    approvals: before.approvals + 1,
    executions: before.executions + 1,
    verification: before.verification + 1,
  });
  const path = `/api/v1/audit/executions/${pending.execution_id}`;
  for (const [headers, expected] of [
    [customer, 200],
    [approver, 200],
    [admin, 200],
    [other, 404],
  ] as const)
    expect((await request.get(path, { headers })).status()).toBe(expected);
  expect((await request.get(path)).status()).toBe(401);
  const actual = await (await request.get(path, { headers: customer })).json();
  const events = actual.timeline as {
    sequence_number: number;
    event_type: string;
    event_id: string;
  }[];
  expect(events.length).toBeGreaterThan(2);
  expect(events.map((event) => event.sequence_number)).toEqual(
    [...events.map((event) => event.sequence_number)].sort((a, b) => a - b),
  );
  expect(new Set(events.map((event) => event.event_id)).size).toBe(events.length);
  expect(events.some((event) => event.event_type === "VERIFICATION_PERFORMED")).toBe(true);
  await signOut(page);
  await login(page, "CUSTOMER", `/audit?execution=${pending.execution_id}`);
  await expect(page.getByRole("status").filter({ hasText: "loaded audit event(s)" })).toBeVisible();
  await capture(page, "01-customer-real-events");
  const beforeLocal = started.length;
  await page.getByLabel("Event category").selectOption("Committed operation");
  await capture(page, "02-committed-filter");
  await page.getByLabel("Search loaded events").fill("unmatched term");
  await expect(page.getByText("No matching loaded events")).toBeVisible();
  expect(started.length).toBe(beforeLocal);
  await page.getByLabel("Search loaded events").fill("");
  await page.getByLabel("Event category").selectOption("");
  await page.getByText("Inspect recorded event").first().click();
  await capture(page, "03-event-detail");
  expect(await state(request)).toEqual(afterWorkflow);
  await signOut(page);
  await login(page, "APPROVER", `/audit?execution=${pending.execution_id}`);
  await expect(page.getByRole("status").filter({ hasText: "loaded audit event(s)" })).toBeVisible();
  const revoke = await request.post(
    `${session().backendOrigin}/__playwright_history_assignment/empty`,
    { headers: { "X-Fixture-Identity": session().identity } },
  );
  expect(revoke.status()).toBe(204);
  expect((await request.get(path, { headers: approver })).status()).toBe(404);
  await page.getByRole("button", { name: "Refresh audit" }).click();
  await expect(page.getByText("Audit unavailable")).toBeVisible();
  await capture(page, "04-assignment-loss");
  await signOut(page);
  await login(page, "ADMIN", `/audit?execution=${pending.execution_id}`);
  await expect(page.getByRole("status").filter({ hasText: "loaded audit event(s)" })).toBeVisible();
  await capture(page, "05-administrator");
  for (const width of [375, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
  expect(external).toEqual([]);
  expect(started.filter((entry) => entry.startsWith("POST ") && !entry.includes("/auth/"))).toEqual(
    [],
  );
  console.log("F9.3 browser requests", {
    started: started.length,
    audit: started.filter((entry) => entry.includes("/audit/executions/")).length,
  });
});
