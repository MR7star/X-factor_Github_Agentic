import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, isolatedSession, test } from "./fixtures";

test.use({ screenshot: "off" });

async function token(
  request: import("@playwright/test").APIRequestContext,
  account: { email: string; password: string },
) {
  const login = await request.post("/api/v1/auth/login", { data: account });
  expect(login.status()).toBe(200);
  return { Authorization: `Bearer ${(await login.json()).access_token}` };
}

async function login(page: Page, account: { email: string; password: string }) {
  await page.goto("/");
  await page.getByLabel("Email address").fill(account.email);
  await page.getByRole("textbox", { name: "Password" }).fill(account.password);
  await page.getByRole("textbox", { name: "Password" }).press("Enter");
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
}

async function capture(page: Page, name: string) {
  await page.screenshot({
    path: `test-results/f7.1/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
}

async function navigate(page: Page, path: string) {
  await page.evaluate((next) => {
    window.history.pushState({}, "", next);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
}

test("real FastAPI agent submission enforces role, scope, idempotency and approval pause", async ({
  request,
}) => {
  const { accounts, backendOrigin } = isolatedSession();
  const before = await (await request.get(`${backendOrigin}/__playwright_resolution_state`)).json();
  const owner = await token(request, accounts.CUSTOMER);
  const other = await token(request, accounts.CUSTOMER_B);
  const approver = await token(request, accounts.APPROVER);
  const unassignedApprover = await token(request, accounts.APPROVER_EMPTY);
  const admin = await token(request, accounts.ADMIN);
  const body = { request: "A damaged product needs replacement on E2E-A-0." };
  expect((await request.post("/api/v1/executions", { data: body })).status()).toBe(401);
  expect(
    (await request.post("/api/v1/executions", { headers: approver, data: body })).status(),
  ).toBe(403);
  expect((await request.post("/api/v1/executions", { headers: admin, data: body })).status()).toBe(
    403,
  );
  const key = randomUUID();
  const first = await request.post("/api/v1/executions", {
    headers: { ...owner, "Idempotency-Key": key },
    data: body,
    timeout: 90_000,
  });
  expect(first.status()).toBe(201);
  const execution = await first.json();
  expect(execution.status).toBe("PAUSED_FOR_APPROVAL");
  expect(execution.approval_id).toBeTruthy();
  const replay = await request.post("/api/v1/executions", {
    headers: { ...owner, "Idempotency-Key": key },
    data: body,
  });
  expect(replay.status()).toBe(200);
  expect(replay.headers()["idempotency-replayed"]).toBe("true");
  expect((await replay.json()).execution_id).toBe(execution.execution_id);
  expect(
    (
      await request.post("/api/v1/executions", {
        headers: { ...owner, "Idempotency-Key": key },
        data: { request: "Different request" },
      })
    ).status(),
  ).toBe(409);
  expect(
    (
      await request.get(`/api/v1/executions/${execution.execution_id}`, { headers: owner })
    ).status(),
  ).toBe(200);
  expect(
    (
      await request.get(`/api/v1/executions/${execution.execution_id}`, { headers: other })
    ).status(),
  ).toBe(404);
  expect(
    (
      await request.get(`/api/v1/executions/${execution.execution_id}`, {
        headers: unassignedApprover,
      })
    ).status(),
  ).toBe(404);
  expect(
    (
      await request.get(`/api/v1/executions/${execution.execution_id}`, { headers: approver })
    ).status(),
  ).toBe(200);
  expect(
    (
      await request.get(`/api/v1/executions/${execution.execution_id}`, { headers: admin })
    ).status(),
  ).toBe(200);
  const auditPath = `/api/v1/audit/executions/${execution.execution_id}`;
  expect((await request.get(auditPath)).status()).toBe(401);
  expect((await request.get(auditPath, { headers: other })).status()).toBe(404);
  expect((await request.get(auditPath, { headers: unassignedApprover })).status()).toBe(404);
  for (const headers of [owner, approver, admin]) {
    const audit = await request.get(auditPath, { headers });
    expect(audit.status()).toBe(200);
    const history = await audit.json();
    expect(history.timeline.length).toBeGreaterThan(0);
    expect(history.timeline.map((event) => event.sequence_number)).toEqual(
      [...history.timeline.map((event) => event.sequence_number)].sort((a, b) => a - b),
    );
    expect(history.timeline.some((event) => event.event_type === "APPROVAL_REQUESTED")).toBe(true);
    expect(JSON.stringify(history.timeline)).not.toContain("raw_arguments");
  }
  const ownerList = await (await request.get("/api/v1/executions", { headers: owner })).json();
  const otherList = await (await request.get("/api/v1/executions", { headers: other })).json();
  expect(ownerList.items.some((row) => row.execution_id === execution.execution_id)).toBe(true);
  expect(otherList.items.some((row) => row.execution_id === execution.execution_id)).toBe(false);
  const after = await (await request.get(`${backendOrigin}/__playwright_resolution_state`)).json();
  expect(after.approvals).toBe(before.approvals + 1);
  expect(after.executions).toBe(before.executions + 1);
  expect(after.replacements).toBe(before.replacements);
  expect(after.available).toBe(before.available);
  expect(after.reserved).toBe(before.reserved);
});

test("customer workspace confirms once, shows persisted paused and completed outcomes, and remains responsive", async ({
  page,
  request,
}) => {
  mkdirSync("test-results/f7.1", { recursive: true });
  const { accounts, baseURL } = isolatedSession();
  const offOrigin: string[] = [];
  const submits: string[] = [];
  let statusReads = 0;
  page.on("request", (request) => {
    if (!request.url().startsWith(baseURL)) offOrigin.push(request.url());
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/executions" && request.method() === "POST")
      submits.push(request.postData() ?? "");
    if (/^\/api\/v1\/executions\/[0-9a-f-]+$/.test(path)) statusReads += 1;
  });
  const owner = await token(request, accounts.CUSTOMER);
  const orders = await (await request.get("/api/v1/resources/orders", { headers: owner })).json();
  const orderId = orders.find((row) => row.order_number === "E2E-A-0")?.id;
  expect(orderId).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 950 });
  await login(page, accounts.CUSTOMER);
  await page.getByRole("link", { name: "New Resolution Request" }).click();
  await expect(page.getByRole("heading", { name: "New Resolution" })).toBeVisible();
  await expect(page.getByText(/Fixture Customer A/)).toBeVisible();
  expect(submits).toHaveLength(0);
  await capture(page, "workspace-dark");
  await capture(page, "customer-context");
  await page.getByRole("combobox", { name: "Color theme" }).click();
  await page.getByRole("option", { name: "Light" }).click();
  await capture(page, "workspace-light");
  await page.getByLabel("Related order (optional)").selectOption(orderId);
  await capture(page, "authorized-order-selection");
  await navigate(page, `/enterprise/orders/${orderId}`);
  await page.getByRole("link", { name: "Resolve an issue with this order" }).click();
  await expect(page.getByLabel("Related order (optional)")).toHaveValue(orderId);
  await capture(page, "prefilled-order-context");
  await page.getByRole("button", { name: "Review request" }).click();
  await expect(page.getByRole("alert")).toContainText("Describe the issue");
  await capture(page, "validation-error");
  await page.getByLabel("Issue description").fill("A damaged headset needs replacement.");
  await page.getByRole("button", { name: "Review request" }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "Order E2E-A-0: A damaged headset needs replacement.",
  );
  await capture(page, "submission-confirmation");
  let release!: () => void;
  await page.route("**/api/v1/executions", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch({ timeout: 90_000 });
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    await route.fulfill({ response });
  });
  await page
    .getByRole("button", { name: "Confirm and submit" })
    .evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
  await expect(page.getByText("Submitting resolution request.", { exact: false })).toBeVisible();
  await expect.poll(() => submits.length).toBe(1);
  await expect.poll(() => typeof release).toBe("function");
  await capture(page, "submission-pending");
  release();
  await expect(page.getByRole("region", { name: "Execution outcome" })).toContainText(
    "Paused for approval",
  );
  await page.unroute("**/api/v1/executions");
  expect(submits).toHaveLength(1);
  await capture(page, "approval-paused");
  const executionLink = page.getByRole("link", { name: "View execution record" });
  await executionLink.click();
  await expect(page.getByRole("heading", { name: "Execution record" })).toBeVisible();
  // Longer recorded workflows keep the technical log collapsed on entry.
  const technicalLog = page.getByText("Agent activity and technical log", { exact: true });
  await expect(technicalLog).toBeVisible();
  if (!(await page.getByRole("heading", { name: "Recorded activity" }).isVisible())) {
    await technicalLog.press("Enter");
  }
  await expect(page.getByRole("heading", { name: "Recorded activity" })).toBeVisible();
  await expect(page.getByText("Approval requested", { exact: true })).toBeVisible();
  await capture(page, "execution-detail");
  expect(statusReads).toBeGreaterThanOrEqual(1);
  await page.setViewportSize({ width: 375, height: 812 });
  await capture(page, "mobile-execution-outcome");
  await navigate(page, "/resolution");
  await capture(page, "mobile-resolution-form");
  await page.getByLabel("Issue description").fill("What is the status of my most recent order?");
  await page.getByRole("button", { name: "Review request" }).click();
  await capture(page, "mobile-confirmation");
  await page.getByRole("button", { name: "Confirm and submit" }).click();
  await expect(page.getByRole("region", { name: "Execution outcome" })).toContainText("Completed");
  await capture(page, "successful-execution");
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await capture(page, "collapsed-sidebar");
  for (const width of [375, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 950 });
    await expect(page.getByRole("heading", { name: "New Resolution" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
  expect(offOrigin).toEqual([]);
});

test("lost response stays uncertain; rejected request and unauthorized route do not execute", async ({
  page,
  request,
}) => {
  mkdirSync("test-results/f7.1", { recursive: true });
  const { accounts } = isolatedSession();
  await login(page, accounts.CUSTOMER);
  await page.getByRole("link", { name: "New Resolution Request" }).click();
  let submissions = 0;
  await page.route("**/api/v1/executions", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    submissions += 1;
    await route.fetch({ timeout: 90_000 });
    await route.abort("failed");
  });
  await page.getByLabel("Issue description").fill("What is the status of E2E-A-0?");
  await page.getByRole("button", { name: "Review request" }).click();
  await page.getByRole("button", { name: "Confirm and submit" }).click();
  await expect(page.getByText("Submission outcome unknown")).toBeVisible();
  expect(submissions).toBe(1);
  await capture(page, "ambiguous-outcome");
  await page.getByRole("button", { name: "Inspect recent executions" }).click();
  await expect(page.getByRole("link", { name: /[0-9a-f]{8}-/ }).first()).toBeVisible();
  await capture(page, "recent-execution-reconciliation");
  expect(submissions).toBe(1);
  await page.unroute("**/api/v1/executions");
  await page.getByRole("button", { name: "Start a different request" }).click();
  await page.route("**/api/v1/executions", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 422,
          contentType: "application/json",
          body: JSON.stringify({ detail: [] }),
        })
      : route.continue(),
  );
  await page.getByLabel("Issue description").fill("A different request");
  await page.getByRole("button", { name: "Review request" }).click();
  await page.getByRole("button", { name: "Confirm and submit" }).click();
  await expect(page.getByText("Request rejected")).toBeVisible();
  await capture(page, "failed-submission");
  await page.unroute("**/api/v1/executions");
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: /Sign out/ }).click();
  await login(page, accounts.APPROVER);
  await navigate(page, "/resolution");
  await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();
  await capture(page, "unauthorized-access");
  const headers = await token(request, accounts.APPROVER);
  expect(
    (await request.post("/api/v1/executions", { headers, data: { request: "test" } })).status(),
  ).toBe(403);
});

test("a late agent response cannot appear after logout and another customer signs in", async ({
  page,
}) => {
  const { accounts } = isolatedSession();
  const submits: string[] = [];
  let release!: () => void;
  await page.route("**/api/v1/executions", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    submits.push(route.request().postData() ?? "");
    const response = await route.fetch({ timeout: 90_000 });
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    await route.fulfill({ response });
  });
  await login(page, accounts.CUSTOMER);
  await page.getByRole("link", { name: "New Resolution Request" }).click();
  await page.getByLabel("Issue description").fill("What is the status of E2E-A-0?");
  await page.getByRole("button", { name: "Review request" }).click();
  await page.getByRole("button", { name: "Confirm and submit" }).click();
  await expect.poll(() => typeof release).toBe("function");
  expect(submits).toHaveLength(1);

  await navigate(page, "/");
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: /Sign out/ }).click();
  await login(page, accounts.CUSTOMER_B);
  release();
  await page.getByRole("link", { name: "New Resolution Request" }).click();
  await expect(page.getByText(/Fixture Customer B/)).toBeVisible();
  await expect(page.getByLabel("Issue description")).toHaveValue("");
  await expect(page.getByRole("region", { name: "Execution outcome" })).toHaveCount(0);
  expect(submits).toHaveLength(1);
});

test("authoritative unavailable runtime disables confirmation without contacting a provider", async ({
  page,
}) => {
  mkdirSync("test-results/f7.1", { recursive: true });
  const { accounts } = isolatedSession();
  await page.route("**/api/v1/runtime", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ execution_mode: "LIVE", agent_execution_status: "unavailable" }),
    }),
  );
  await login(page, accounts.CUSTOMER);
  await page.getByRole("link", { name: "New Resolution Request" }).click();
  await expect(page.getByRole("button", { name: "Review request" })).toBeDisabled();
  await capture(page, "runtime-limitation");
});

test("failed execution and synthetic untrusted agent text render safely", async ({
  page,
  request,
}) => {
  mkdirSync("test-results/f7.1", { recursive: true });
  const { accounts } = isolatedSession();
  const owner = await token(request, accounts.CUSTOMER);
  const profile = await (await request.get("/api/v1/resources/me", { headers: owner })).json();
  await page.route("**/api/v1/executions", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            execution_id: randomUUID(),
            customer_id: profile.id,
            status: "FAILED",
            request: "Synthetic failed request",
            current_step: "finalize",
            iterations: 1,
            tool_calls: 0,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            approval_id: null,
            final_response: "<script>window.agentFixtureExecuted=true</script> is untrusted text.",
          }),
        })
      : route.continue(),
  );
  await login(page, accounts.CUSTOMER);
  await page.getByRole("link", { name: "New Resolution Request" }).click();
  await page.getByLabel("Issue description").fill("Synthetic failed request");
  await page.getByRole("button", { name: "Review request" }).click();
  await page.getByRole("button", { name: "Confirm and submit" }).click();
  await expect(page.getByRole("region", { name: "Execution outcome" })).toContainText("Failed");
  await capture(page, "failed-execution");
  expect(
    await page.evaluate(
      () => (window as Window & { agentFixtureExecuted?: boolean }).agentFixtureExecuted,
    ),
  ).toBeUndefined();
  await capture(page, "safe-agent-output");
});
