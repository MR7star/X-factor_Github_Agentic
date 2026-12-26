import { mkdirSync } from "node:fs";
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, isolatedSession, openActivityLog, test } from "./fixtures";

test.use({ screenshot: "off" });

async function bearer(request: APIRequestContext, account: { email: string; password: string }) {
  const response = await request.post("/api/v1/auth/login", { data: account });
  expect(response.status()).toBe(200);
  return { Authorization: `Bearer ${(await response.json()).access_token}` };
}

async function login(page: Page, account: { email: string; password: string }) {
  await page.goto("/");
  await page.getByLabel("Email address").fill(account.email);
  await page.getByRole("textbox", { name: "Password" }).fill(account.password);
  await page.getByRole("textbox", { name: "Password" }).press("Enter");
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
}

async function signOut(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: /Sign out/ }).click();
}

async function navigate(page: Page, path: string) {
  await page.evaluate((next) => {
    window.history.pushState({}, "", next);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
}

async function capture(page: Page, name: string) {
  mkdirSync("test-results/f7.3", { recursive: true });
  await page.screenshot({
    path: `test-results/f7.3/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
}

test("actual approved replacement exposes persisted policy, operation and independent verification evidence", async ({
  page,
  request,
}) => {
  const { accounts, baseURL, backendOrigin } = isolatedSession();
  const customer = await bearer(request, accounts.CUSTOMER);
  const approver = await bearer(request, accounts.APPROVER);
  const other = await bearer(request, accounts.CUSTOMER_B);
  const unassigned = await bearer(request, accounts.APPROVER_EMPTY);
  const admin = await bearer(request, accounts.ADMIN);
  const before = await (await request.get(`${backendOrigin}/__playwright_resolution_state`)).json();
  const submitted = await request.post("/api/v1/executions", {
    headers: { ...customer, "Idempotency-Key": "f73-replacement-evidence-0001" },
    data: { request: "A damaged product needs replacement on E2E-A-0." },
    timeout: 90_000,
  });
  expect(submitted.status()).toBe(201);
  const pending = await submitted.json();
  expect(pending.status).toBe("PAUSED_FOR_APPROVAL");
  const approved = await request.post(`/api/v1/approvals/${pending.approval_id}/approve`, {
    headers: approver,
    data: { reason: "Approved for isolated evidence verification." },
  });
  expect(approved.status()).toBe(200);
  const resumed = await request.post(`/api/v1/executions/${pending.execution_id}/resume`, {
    headers: customer,
    timeout: 90_000,
  });
  expect(resumed.status()).toBe(200);
  expect((await resumed.json()).status).toBe("COMPLETED");
  const verificationPath = `/api/v1/verification/executions/${pending.execution_id}`;
  const auditPath = `/api/v1/audit/executions/${pending.execution_id}`;
  const verified = await (await request.get(verificationPath, { headers: customer })).json();
  expect(verified.results.length).toBeGreaterThan(0);
  expect(
    verified.results.some(
      (item) => item.status === "VERIFIED" && item.verification_type === "REPLACEMENT",
    ),
  ).toBe(true);
  const history = await (await request.get(auditPath, { headers: customer })).json();
  expect(history.timeline.some((item) => item.event_type === "OPERATION_COMMITTED")).toBe(true);
  expect(history.timeline.some((item) => item.event_type === "VERIFICATION_PERFORMED")).toBe(true);
  expect(history.policy_evidence_references.length).toBeGreaterThan(0);
  const after = await (await request.get(`${backendOrigin}/__playwright_resolution_state`)).json();
  expect(after.replacements).toBe(before.replacements + 1);
  expect(after.reserved).toBeGreaterThan(before.reserved);
  console.log("Isolated replacement state", { before, after });

  for (const headers of [customer, approver, admin]) {
    expect((await request.get(verificationPath, { headers })).status()).toBe(200);
  }
  for (const headers of [other, unassigned]) {
    expect((await request.get(verificationPath, { headers })).status()).toBe(404);
  }
  expect((await request.get(verificationPath)).status()).toBe(401);

  const observed: { method: string; path: string }[] = [];
  const external: string[] = [];
  page.on("request", (entry) => {
    if (!entry.url().startsWith(baseURL)) external.push(entry.url());
    if (entry.url().includes(`/executions/${pending.execution_id}`)) {
      observed.push({ method: entry.method(), path: new URL(entry.url()).pathname });
    }
  });
  await login(page, accounts.CUSTOMER);
  await navigate(page, `/resolution/executions/${pending.execution_id}`);
  await expect(page.getByRole("heading", { name: "Independent verification" })).toBeVisible();
  await expect(page.getByText("Verified", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Historical policy references" })).toBeVisible();
  await openActivityLog(page, "Operation committed");
  await expect(page.getByText("Operation committed", { exact: true }).first()).toBeVisible();
  await capture(page, "01-evidence-overview-dark");
  await capture(page, "03-completed-summary");
  await capture(page, "05-historical-policy-evidence");
  await page.getByRole("combobox", { name: "Color theme" }).click();
  await page.getByRole("option", { name: "Light" }).click();
  await capture(page, "02-evidence-overview-light");
  await capture(page, "08-enterprise-operation-evidence");
  await capture(page, "09-independently-verified-outcome");
  const inspector = page.getByText("Inspect recorded verification evidence").first();
  const beforeInspect = observed.length;
  await inspector.click();
  expect(observed.length).toBe(beforeInspect);
  await capture(page, "10-verification-check-inspection");
  await page.getByRole("link", { name: "Open current policy library" }).first().focus();
  await capture(page, "06-policy-reference-inspection");
  await page.setViewportSize({ width: 375, height: 900 });
  await capture(page, "20-mobile-resolution-evidence");
  await capture(page, "21-mobile-verification-inspection");
  for (const width of [375, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 950 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
  const beforeRefresh = observed.length;
  await page.getByRole("button", { name: "Refresh status" }).click();
  await expect.poll(() => observed.length).toBe(beforeRefresh + 3);
  expect(observed.every((entry) => entry.method === "GET")).toBe(true);
  expect(external).toEqual([]);
  console.log("Execution evidence request counts", {
    beforeRefresh,
    inspection: 0,
    refresh: observed.length - beforeRefresh,
  });
});

test("paused, missing, failed and scoped evidence views distinguish actual records from controlled responses", async ({
  page,
  request,
}) => {
  const { accounts } = isolatedSession();
  const customer = await bearer(request, accounts.CUSTOMER);
  const submitted = await request.post("/api/v1/executions", {
    headers: { ...customer, "Idempotency-Key": "f73-paused-evidence-0002" },
    data: { request: "A damaged product needs replacement on E2E-A-0." },
    timeout: 90_000,
  });
  expect(submitted.status()).toBe(201);
  const pending = await submitted.json();
  expect(pending.status).toBe("PAUSED_FOR_APPROVAL");
  const id = pending.execution_id as string;
  const path = `/resolution/executions/${id}`;
  const auditPattern = `**/api/v1/audit/executions/${id}`;
  const verificationPattern = `**/api/v1/verification/executions/${id}`;
  const detailPattern = `**/api/v1/executions/${id}`;
  const actualAudit = await (
    await request.get(`/api/v1/audit/executions/${id}`, { headers: customer })
  ).json();
  await login(page, accounts.CUSTOMER);
  await navigate(page, path);
  await expect(page.getByRole("heading", { name: "Independent verification" })).toBeVisible();
  await expect(page.getByText(/No independent verification records were returned/)).toBeVisible();
  await capture(page, "04-approval-paused-summary");
  await capture(page, "15-missing-recovery-evidence");

  await page.route(auditPattern, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...actualAudit, timeline: [] }),
    }),
  );
  await page.getByRole("button", { name: "Refresh status" }).click();
  await expect(page.getByText(/No historical policy references were returned/)).toBeVisible();
  await capture(page, "07-missing-policy-evidence-controlled");
  await page.unroute(auditPattern);
  await page.getByRole("button", { name: "Refresh status" }).click();
  await openActivityLog(page, "Approval requested");
  await expect(page.getByText("Approval requested", { exact: true })).toBeVisible();

  const baseRecord = {
    verification_id: "11111111-1111-4111-8111-111111111111",
    execution_id: id,
    operation_id: null,
    verification_type: "REPLACEMENT",
    status: "FAILED",
    reason_code: "MISSING_OPERATION_RECORD",
    attempt_number: 1,
    verified_at: "2026-12-15T10:00:00Z",
    evidence: [{ matching_rows: 0 }],
    policy_references: [],
    approval_references: [],
  };
  await page.route(verificationPattern, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        execution_id: id,
        results: [
          baseRecord,
          {
            ...baseRecord,
            verification_id: "22222222-2222-4222-8222-222222222222",
            status: "INCONCLUSIVE",
            attempt_number: 2,
          },
        ],
      }),
    }),
  );
  await page.getByRole("button", { name: "Refresh verification records" }).click();
  await expect(page.getByText("Inconclusive", { exact: true })).toBeVisible();
  await capture(page, "11-multiple-verification-attempts-controlled");
  await capture(page, "12-verification-failure-controlled");
  await page.unroute(verificationPattern);

  await page.route(auditPattern, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...actualAudit,
        timeline: [
          ...actualAudit.timeline,
          {
            event_id: "33333333-3333-4333-8333-333333333333",
            execution_id: id,
            sequence_number: actualAudit.timeline.length + 1,
            event_type: "RECOVERY_ATTEMPTED",
            actor_category: "system",
            occurred_at: "2026-12-15T10:05:00Z",
            metadata: { mode: "idempotent_reconciliation" },
          },
        ],
      }),
    }),
  );
  await page.getByRole("button", { name: "Refresh status" }).click();
  await expect(page.getByText("Mode: idempotent_reconciliation")).toBeVisible();
  await capture(page, "14-recovery-evidence-controlled");
  await page.unroute(auditPattern);

  await page.route(detailPattern, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...pending, status: "COMPLETED" }),
    }),
  );
  await page.route(verificationPattern, (route) =>
    route.fulfill({ status: 503, contentType: "application/json", body: "{}" }),
  );
  await page.getByRole("button", { name: "Refresh status" }).click();
  await expect(page.getByText("Independent verification unavailable")).toBeVisible();
  await capture(page, "13-completed-unavailable-verification-controlled");
  await page.unroute(detailPattern);
  await page.unroute(verificationPattern);

  await page.route(detailPattern, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...pending, status: "FAILED" }),
    }),
  );
  await page.getByRole("button", { name: "Refresh status" }).click();
  await expect(page.getByText(/persisted execution status is failed/)).toBeVisible();
  await capture(page, "16-failed-execution-controlled");
  await page.unroute(detailPattern);

  await page.route(auditPattern, (route) =>
    route.fulfill({ status: 503, contentType: "application/json", body: "{}" }),
  );
  await page.route(verificationPattern, (route) =>
    route.fulfill({ status: 503, contentType: "application/json", body: "{}" }),
  );
  await page.getByRole("button", { name: "Refresh status" }).click();
  await expect(page.getByText("Independent verification unavailable")).toBeVisible();
  await expect(page.getByText("Recorded activity unavailable")).toBeVisible();
  await capture(page, "17-independent-evidence-failure-controlled");
  await page.unroute(auditPattern);
  await page.unroute(verificationPattern);

  await page.route(verificationPattern, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        execution_id: id,
        results: [
          {
            ...baseRecord,
            reason_code: "<script>window.evidenceFixtureExecuted=true</script>",
            evidence: [
              {
                replacement_id: "<script>window.evidenceFixtureExecuted=true</script>",
                refund_id: "LONG-" + "A".repeat(500),
                raw_output: "private",
              },
            ],
          },
        ],
      }),
    }),
  );
  await page.getByRole("button", { name: "Retry verification read" }).click();
  await expect(
    page.getByText("<script>window.evidenceFixtureExecuted=true</script>").first(),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as Window & { evidenceFixtureExecuted?: boolean }).evidenceFixtureExecuted,
    ),
  ).toBeUndefined();
  expect(await page.getByText("private").count()).toBe(0);
  await capture(page, "22-long-untrusted-evidence-controlled");
  await page.unroute(verificationPattern);

  await signOut(page);
  await login(page, accounts.APPROVER);
  await navigate(page, path);
  await expect(page.getByRole("heading", { name: "Independent verification" })).toBeVisible();
  await capture(page, "18-approver-evidence");
  await signOut(page);
  await login(page, accounts.ADMIN);
  await navigate(page, path);
  await expect(page.getByRole("heading", { name: "Independent verification" })).toBeVisible();
  await capture(page, "19-administrator-evidence");
});
