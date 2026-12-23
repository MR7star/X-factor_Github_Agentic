import { mkdirSync } from "node:fs";
import { expect, test as base, type APIRequestContext, type Page } from "@playwright/test";
import { startIsolatedSession } from "./global-setup.mjs";
import type { isolatedSession as defaultSession } from "./fixtures";

type Session = ReturnType<typeof defaultSession>;
let fixture: Session | undefined;
const test = base.extend<object, { workflowSession: Session }>({
  workflowSession: [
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
  baseURL: async ({ workflowSession }, provide) => provide(workflowSession.baseURL),
});

function session() {
  if (!fixture) throw new Error("Missing isolated workflow session.");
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
async function bearer(request: APIRequestContext, role: keyof Session["accounts"]) {
  const result = await request.post("/api/v1/auth/login", { data: session().accounts[role] });
  expect(result.status()).toBe(200);
  return { Authorization: `Bearer ${(await result.json()).access_token}` };
}
async function state(request: APIRequestContext) {
  const result = await request.get(`${session().backendOrigin}/__playwright_resolution_state`);
  expect(result.status()).toBe(200);
  return result.json();
}
async function capture(page: Page, name: string) {
  mkdirSync("test-results/f11.3", { recursive: true });
  await page.screenshot({
    path: `test-results/f11.3/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
}
async function submit(page: Page, complaint: string) {
  await page.getByLabel("Issue description").fill(complaint);
  await page.getByRole("button", { name: "Review request" }).click();
  await capture(page, "01-customer-submission");
  const created = page.waitForResponse(
    (res) => res.url().endsWith("/api/v1/executions") && res.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Confirm and submit" }).click();
  const result = await created;
  expect(result.status(), await result.text()).toBe(201);
  return result.json() as Promise<{ execution_id: string; approval_id: string; status: string }>;
}

test("browser replacement and simulated refund preserve exact effects and independent evidence", async ({
  page,
  request,
  context,
}) => {
  test.setTimeout(240_000);
  const initial = await state(request);
  const customer = await bearer(request, "CUSTOMER");
  const approver = await bearer(request, "APPROVER");
  const other = await bearer(request, "CUSTOMER_B");
  await login(page, "CUSTOMER", "/resolution");
  const replacement = await submit(page, "A damaged product needs replacement on E2E-A-0.");
  expect(replacement.status).toBe("PAUSED_FOR_APPROVAL");
  await page.getByRole("link", { name: "View execution record" }).click();
  await expect(page.getByText(/An authorized operator decision is required/)).toBeVisible();
  await capture(page, "02-paused-replacement");

  const operator = await context.newPage();
  await login(operator, "APPROVER", "/approvals");
  await expect(
    operator.getByRole("link", { name: replacement.approval_id, exact: true }),
  ).toBeVisible();
  await capture(operator, "03-approver-queue");
  await operator.getByRole("link", { name: replacement.approval_id, exact: true }).click();
  await expect(operator.getByRole("heading", { name: "Approval detail" })).toBeVisible();
  await expect(operator.getByText("Quantity:").first()).toBeVisible();
  await capture(operator, "04-approver-review");
  const review = operator.getByRole("button", { name: "Review approval" });
  await review.focus();
  await operator.keyboard.press("Enter");
  await expect(operator.getByRole("dialog", { name: "Confirm approval" })).toBeVisible();
  await capture(operator, "05-keyboard-confirmation");
  await operator.getByRole("button", { name: /Confirm .* approval/ }).click();
  await expect(
    operator.getByText(/Approval recorded\. The customer can separately resume/),
  ).toBeVisible();
  await capture(operator, "06-approved-replacement");
  expect((await state(request)).replacements).toBe(initial.replacements);

  await page.getByRole("button", { name: "Refresh approval and execution" }).click();
  await expect(page.getByRole("button", { name: "Resume execution" })).toBeEnabled();
  const denied = await context.newPage();
  await login(denied, "CUSTOMER_B", "/enterprise/inventory");
  await expect(denied.getByRole("heading", { name: "My Overview" })).toBeVisible();
  await denied.evaluate(() => {
    window.history.pushState(null, "", "/enterprise/inventory");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(denied.getByText("Access denied", { exact: true })).toBeVisible();
  await capture(denied, "07-authorization-denied");
  await denied.close();
  await page.getByRole("button", { name: "Resume execution" }).click();
  await capture(page, "08-customer-resume");
  await page.getByRole("button", { name: "Confirm resume" }).click();
  await expect(page.getByText("Verified", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Resolution checkpoints" })).toContainText(
    "Recorded: Approval granted",
  );
  await capture(page, "09-verified-replacement");
  const afterReplacement = await state(request);
  expect(afterReplacement).toMatchObject({
    available: initial.available - 1,
    reserved: initial.reserved + 1,
    replacements: initial.replacements + 1,
    approvals: initial.approvals + 1,
    executions: initial.executions + 1,
    verification: initial.verification + 1,
    refunds: initial.refunds,
  });
  const replacementApproval = `/api/v1/approvals/${replacement.approval_id}`;
  expect(
    (await (await request.get(replacementApproval, { headers: approver })).json()).status,
  ).toBe("CONSUMED");
  expect(
    (
      await request.post(`/api/v1/executions/${replacement.execution_id}/resume`, {
        headers: customer,
      })
    ).status(),
  ).toBe(409);
  expect((await state(request)).replacements).toBe(afterReplacement.replacements);
  expect(
    (
      await request.get(`/api/v1/verification/executions/${replacement.execution_id}`, {
        headers: other,
      })
    ).status(),
  ).toBe(404);

  await login(page, "CUSTOMER", "/requests");
  await expect(page.getByRole("main")).toContainText(replacement.execution_id);
  await capture(page, "10-execution-history");
  await login(page, "CUSTOMER", `/verification?execution=${replacement.execution_id}`);
  await expect(page.getByRole("list", { name: "Loaded verification outcomes" })).toContainText(
    "1 verified loaded attempts",
  );
  await capture(page, "11-verification-center");
  await login(page, "CUSTOMER", `/audit?execution=${replacement.execution_id}`);
  await expect(page.getByRole("main")).toContainText("OPERATION_COMMITTED");
  await capture(page, "12-audit-center");

  const inconsistent = await request.post(
    `${session().backendOrigin}/__playwright_verification_failure/${replacement.execution_id}`,
    {
      headers: { "X-Fixture-Identity": session().identity },
    },
  );
  expect(inconsistent.status()).toBe(200);
  expect((await inconsistent.json()).status).toBe("FAILED");
  await login(page, "CUSTOMER", `/verification?execution=${replacement.execution_id}`);
  await expect(page.getByRole("list", { name: "Loaded verification outcomes" })).toContainText(
    "1 failed loaded attempts",
  );
  await capture(page, "13-genuine-verifier-failure");

  const clearReservation = await request.post(
    `${session().backendOrigin}/__playwright_clear_refund_reservation`,
    {
      headers: { "X-Fixture-Identity": session().identity },
    },
  );
  expect(clearReservation.status()).toBe(204);
  await login(page, "CUSTOMER", "/resolution");
  const refund = await submit(page, "Please refund the damaged product on E2E-A-0.");
  expect(refund.status).toBe("PAUSED_FOR_APPROVAL");
  const refundApproval = await request.get(`/api/v1/approvals/${refund.approval_id}`, {
    headers: approver,
  });
  expect(refundApproval.status()).toBe(200);
  expect((await refundApproval.json()).operation).toBe("process_refund");
  await capture(page, "14-refund-paused");
  const decided = await request.post(`/api/v1/approvals/${refund.approval_id}/approve`, {
    headers: approver,
    data: { reason: "Fictional partial refund" },
  });
  expect(decided.status()).toBe(200);
  expect((await decided.json()).status).toBe("APPROVED");
  await page.getByRole("link", { name: "View execution record" }).click();
  await page.getByRole("button", { name: "Refresh approval and execution" }).click();
  await page.getByRole("button", { name: "Resume execution" }).click();
  await page.getByRole("button", { name: "Confirm resume" }).click();
  await expect(page.getByText("Verified", { exact: true })).toBeVisible();
  const refundEvidence = await request.get(
    `/api/v1/verification/executions/${refund.execution_id}`,
    { headers: customer },
  );
  expect(refundEvidence.status()).toBe(200);
  const refundResult = (await refundEvidence.json()).results[0];
  expect(refundResult.status).toBe("VERIFIED");
  expect(refundResult.verification_type).toBe("REFUND");
  expect(refundResult.evidence[0].refund_amount).toMatch(/^\d+\.\d{2}$/);
  await page.setViewportSize({ width: 375, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await capture(page, "15-mobile-verified-simulated-refund");
  const final = await state(request);
  expect(final).toMatchObject({
    refunds: initial.refunds + 1,
    replacements: initial.replacements + 1,
    available: initial.available - 1,
    reserved: initial.reserved + 1,
    approvals: initial.approvals + 2,
    executions: initial.executions + 2,
    verification: initial.verification + 3,
  });
  expect(
    (
      await request.post(`/api/v1/executions/${refund.execution_id}/resume`, { headers: customer })
    ).status(),
  ).toBe(409);
  expect((await state(request)).refunds).toBe(final.refunds);
});
