import { mkdirSync } from "node:fs";
import { expect, test as base, type APIRequestContext, type Page } from "@playwright/test";
import { startIsolatedSession } from "./global-setup.mjs";
import type { isolatedSession as defaultSession } from "./fixtures";

type Session = ReturnType<typeof defaultSession>;
let approvalSession: Session | undefined;
const test = base.extend<object, { approvalSession: Session }>({
  approvalSession: [
    // Playwright requires object destructuring for fixtures without dependencies.
    // eslint-disable-next-line no-empty-pattern
    async ({}, provide) => {
      const { session, cleanup } = await startIsolatedSession({ production: true });
      approvalSession = session as Session;
      try {
        await provide(approvalSession);
      } finally {
        await cleanup();
      }
    },
    { scope: "worker", timeout: 120_000 },
  ],
  baseURL: async ({ approvalSession }, provide) => provide(approvalSession.baseURL),
});

function isolatedSession(): Session {
  if (!approvalSession) throw new Error("Approval test session is unavailable.");
  return approvalSession;
}

type Account = keyof ReturnType<typeof isolatedSession>["accounts"];
type Pending = { execution_id: string; approval_id: string };

async function login(page: Page, role: Account, path: string) {
  await page.goto(path);
  const account = isolatedSession().accounts[role];
  await page.getByLabel("Email address").fill(account.email);
  await page.getByRole("textbox", { name: "Password" }).fill(account.password);
  await page.getByRole("textbox", { name: "Password" }).press("Enter");
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
}

async function bearer(request: APIRequestContext, role: Account) {
  const res = await request.post("/api/v1/auth/login", { data: isolatedSession().accounts[role] });
  expect(res.status()).toBe(200);
  return { Authorization: `Bearer ${(await res.json()).access_token}` };
}

async function submit(
  request: APIRequestContext,
  requestText = "A damaged product needs replacement on E2E-A-0.",
): Promise<Pending> {
  const headers = await bearer(request, "CUSTOMER");
  const res = await request.post("/api/v1/executions", { headers, data: { request: requestText } });
  expect(res.status()).toBe(201);
  const data = await res.json();
  expect(data.status).toBe("PAUSED_FOR_APPROVAL");
  return data;
}

function paths(row: Pending) {
  return {
    approval: `/api/v1/approvals/${row.approval_id}`,
    execution: `/api/v1/executions/${row.execution_id}`,
    detail: `/approvals/${row.approval_id}`,
    customer: `/resolution/executions/${row.execution_id}`,
  };
}

async function capture(page: Page, name: string) {
  mkdirSync("test-results/f8.1", { recursive: true });
  await page.screenshot({
    path: `test-results/f8.1/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
}

async function state(request: APIRequestContext) {
  return (
    await request.get(`${isolatedSession().backendOrigin}/__playwright_resolution_state`)
  ).json();
}

function dimensions(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth);
}

function observe(page: Page) {
  const started: string[] = [];
  const completed: string[] = [];
  const external: string[] = [];
  const errors: string[] = [];
  const { baseURL } = isolatedSession();
  page.on("request", (entry) => {
    const url = new URL(entry.url());
    if (url.origin !== baseURL) external.push(url.origin);
    if (url.pathname.startsWith("/api/v1/")) started.push(`${entry.method()} ${url.pathname}`);
  });
  page.on("requestfinished", (entry) => {
    const url = new URL(entry.url());
    if (url.pathname.startsWith("/api/v1/")) completed.push(`${entry.method()} ${url.pathname}`);
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return { started, completed, external, errors };
}

test("operator and customer complete an authorized replacement with a lost resume response", async ({
  page,
  request,
  context,
}) => {
  test.setTimeout(120_000);
  const before = await state(request);
  await login(page, "CUSTOMER", "/resolution");
  const customerTraffic = observe(page);
  await page
    .getByLabel("Issue description")
    .fill("A damaged product needs replacement on E2E-A-0.");
  await page.getByRole("button", { name: "Review request" }).click();
  const created = page.waitForResponse(
    (res) => res.url().endsWith("/api/v1/executions") && res.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Confirm and submit" }).click();
  const submitted = await created;
  expect(submitted.status(), await submitted.text()).toBe(201);
  const row = (await submitted.json()) as Pending;
  const path = paths(row);
  await page.getByRole("link", { name: "View execution record" }).click();
  await expect(page.getByText(/An authorized operator decision is required/)).toBeVisible();
  await capture(page, "16-customer-pending");

  const operator = await context.newPage();
  const traffic = observe(operator);
  await operator.setViewportSize({ width: 1440, height: 950 });
  await login(operator, "APPROVER", "/approvals");
  const rowLink = () => operator.getByRole("link", { name: row.approval_id, exact: true });
  await expect(rowLink()).toBeVisible();
  await operator.getByRole("combobox", { name: "Color theme" }).click();
  await operator.getByRole("option", { name: "Dark", exact: true }).click();
  await capture(operator, "01-approver-queue-dark");
  await operator.getByRole("combobox", { name: "Color theme" }).click();
  await operator.getByRole("option", { name: "Light", exact: true }).click();
  await capture(operator, "02-approver-queue-light");
  const queueReads = () =>
    traffic.started.filter((entry) => entry === "GET /api/v1/approvals").length;
  const readsBefore = queueReads();
  await operator.getByLabel("Search loaded approvals").fill(row.approval_id);
  await operator.getByLabel("Operation", { exact: true }).selectOption("process_replacement");
  await expect(operator.getByRole("status").filter({ hasText: "1 displayed" })).toBeVisible();
  await capture(operator, "04-queue-filter");
  expect(queueReads() - readsBefore).toBe(0);
  await operator.setViewportSize({ width: 375, height: 880 });
  await capture(operator, "22-mobile-queue");
  await rowLink().click();
  await expect(operator.getByRole("heading", { name: "Approval detail" })).toBeVisible();
  await expect(operator.getByText("Quantity:")).toBeVisible();
  for (const width of [375, 768, 1024, 1440, 1920]) {
    await operator.setViewportSize({ width, height: 950 });
    expect(await dimensions(operator)).toBeLessThanOrEqual(width);
  }
  await capture(operator, "06-approval-detail");
  await capture(operator, "08-replacement-summary");
  await operator.setViewportSize({ width: 375, height: 880 });
  const review = operator.getByRole("button", { name: "Review approval" });
  await review.focus();
  await operator.keyboard.press("Enter");
  await expect(operator.getByRole("dialog", { name: "Confirm approval" })).toBeVisible();
  expect(await dimensions(operator)).toBeLessThanOrEqual(375);
  await capture(operator, "23-mobile-detail-confirmation");
  await operator.keyboard.press("Escape");
  await expect(review).toBeFocused();
  await operator.setViewportSize({ width: 1440, height: 950 });
  await review.click();
  await operator
    .getByLabel("Decision reason (optional)")
    .fill("Reviewed the fictional replacement request.");
  await capture(operator, "09-approve-confirmation");
  const confirm = operator.getByRole("button", { name: /Confirm .* approval/ });
  await confirm.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(
    operator.getByText(/Approval recorded. The customer can separately resume/),
  ).toBeVisible();
  await capture(operator, "11-approved");
  expect(traffic.started.filter((entry) => entry === `POST ${path.approval}/approve`)).toHaveLength(
    1,
  );
  expect((await state(request)).replacements).toBe(before.replacements);

  await page.getByRole("button", { name: "Refresh approval and execution" }).click();
  const resume = page.getByRole("button", { name: "Resume execution" });
  await expect(resume).toBeEnabled();
  await capture(page, "17-customer-approved");
  await resume.click();
  await capture(page, "18-resume-confirmation");
  await page.route(`**${path.execution}/resume`, async (route) => {
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    expect((await response.json()).status).toBe("COMPLETED");
    await route.abort();
  });
  await page
    .getByRole("button", { name: "Confirm resume" })
    .evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
  await expect(page.getByText(/Outcome unknown. The backend may have committed/)).toBeVisible();
  await expect(resume).toBeDisabled();
  await capture(page, "20-resume-response-lost");
  await page.getByRole("button", { name: "Refresh approval and execution" }).click();
  await expect(page.getByText("Verified", { exact: true })).toBeVisible();
  const log = page.getByText("Agent activity and technical log", { exact: true });
  await expect(log).toBeVisible();
  if (!(await page.getByRole("heading", { name: "Recorded activity" }).isVisible())) {
    await log.press("Enter");
  }
  await expect(page.getByRole("heading", { name: "Recorded activity" })).toBeVisible();
  await expect(page.getByText("Operation committed", { exact: true }).first()).toBeVisible();
  await capture(page, "21-independently-verified");
  const after = await state(request);
  expect(after).toMatchObject({
    available: before.available - 1,
    reserved: before.reserved + 1,
    replacements: before.replacements + 1,
    approvals: before.approvals + 1,
    executions: before.executions + 1,
    refunds: before.refunds,
    verification: before.verification + 1,
  });
  const operatorHeaders = await bearer(request, "APPROVER");
  expect(
    (await (await request.get(path.approval, { headers: operatorHeaders })).json()).status,
  ).toBe("CONSUMED");
  expect(
    customerTraffic.started.filter((entry) => entry === `POST ${path.execution}/resume`),
  ).toHaveLength(1);
  expect(customerTraffic.started.some((entry) => entry.includes("/api/v1/approvals"))).toBe(false);
  expect([
    ...traffic.external,
    ...customerTraffic.external,
    ...traffic.errors,
    ...customerTraffic.errors,
  ]).toEqual([]);
  console.log("F8.1 approved", { before, after, operator: traffic, customer: customerTraffic });
});

test("rejection, concealed scope, and cancellation leave temporary enterprise records unchanged", async ({
  page,
  request,
  context,
}) => {
  test.setTimeout(120_000);
  const before = await state(request);
  const row = await submit(request);
  const path = paths(row);
  const customer = await bearer(request, "CUSTOMER");
  const other = await bearer(request, "CUSTOMER_B");
  const empty = await bearer(request, "APPROVER_EMPTY");
  const admin = await bearer(request, "ADMIN");
  expect((await request.get("/api/v1/approvals")).status()).toBe(401);
  expect((await request.get("/api/v1/approvals", { headers: customer })).status()).toBe(403);
  expect(
    (await request.post(`${path.approval}/approve`, { headers: customer, data: {} })).status(),
  ).toBe(403);
  expect((await request.get(`${path.execution}/approval`, { headers: other })).status()).toBe(404);
  expect((await request.get(path.approval, { headers: empty })).status()).toBe(404);
  expect((await request.get(path.approval, { headers: admin })).status()).toBe(200);
  for (const action of ["resume", "cancel"]) {
    expect((await request.post(`${path.execution}/${action}`, { headers: admin })).status()).toBe(
      403,
    );
  }

  await login(page, "ADMIN", "/approvals");
  const operatorRequests = observe(page);
  await expect(page.getByRole("link", { name: row.approval_id, exact: true })).toBeVisible();
  await capture(page, "03-administrator-queue");
  await page.getByRole("link", { name: row.approval_id, exact: true }).click();
  await page.getByRole("button", { name: "Review rejection" }).click();
  const reason = "<script>window.approvalFixtureExecuted=true</script>";
  await page.getByLabel("Decision reason (optional)").fill(reason);
  await capture(page, "10-reject-confirmation");
  await page.getByRole("button", { name: "Confirm rejection" }).click();
  await expect(page.getByText(/Rejection recorded. This approval cannot authorize/)).toBeVisible();
  await expect(page.getByText(`Reason: ${reason}`)).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, "approvalFixtureExecuted"))).toBeUndefined();
  await capture(page, "12-rejected");
  const owner = await context.newPage();
  const ownerRequests = observe(owner);
  await login(owner, "CUSTOMER", path.customer);
  await expect(owner.getByText(/Recorded activity: Approval rejected/)).toBeVisible();
  await expect(owner.getByRole("button", { name: "Resume execution" })).toBeDisabled();
  expect((await request.post(`${path.execution}/resume`, { headers: customer })).status()).toBe(
    409,
  );

  const noScope = await context.newPage();
  await login(noScope, "APPROVER_EMPTY", "/approvals");
  await expect(noScope.getByText("No actionable approvals")).toBeVisible();
  await capture(noScope, "05-empty-queue");
  await login(noScope, "APPROVER_EMPTY", path.detail);
  await expect(noScope.getByText("Approval unavailable", { exact: true })).toBeVisible();
  await capture(noScope, "24-concealed");

  const cancelRow = await submit(request);
  const cancellation = paths(cancelRow);
  await login(owner, "CUSTOMER", cancellation.customer);
  await owner.getByRole("button", { name: "Cancel execution" }).click();
  await capture(owner, "19-cancel-confirmation");
  const cancelResponse = owner.waitForResponse((res) =>
    res.url().endsWith(`${cancellation.execution}/cancel`),
  );
  await owner.getByRole("button", { name: "Confirm cancellation" }).click();
  expect((await cancelResponse).status()).toBe(204);
  await expect(owner.getByText(/Cancellation is recorded/)).toBeVisible();
  expect((await (await request.get(cancellation.approval, { headers: admin })).json()).status).toBe(
    "CANCELLED",
  );
  expect(
    (await request.post(`${cancellation.execution}/resume`, { headers: customer })).status(),
  ).toBe(409);
  const after = await state(request);
  expect(after).toEqual({
    ...before,
    approvals: before.approvals + 2,
    executions: before.executions + 2,
  });
  expect(
    operatorRequests.started.filter((entry) => entry === `POST ${path.approval}/reject`),
  ).toHaveLength(1);
  expect(
    ownerRequests.started.filter((entry) => entry === `POST ${cancellation.execution}/cancel`),
  ).toHaveLength(1);
  expect([
    ...operatorRequests.external,
    ...ownerRequests.external,
    ...operatorRequests.errors,
    ...ownerRequests.errors,
  ]).toEqual([]);
  console.log("F8.1 rejected and cancelled", { before, after });
});

test("real conflicts, lost decision response and 200 EXPIRED require reconciliation", async ({
  page,
  request,
  context,
}) => {
  test.setTimeout(120_000);
  const before = await state(request);
  const customer = await bearer(request, "CUSTOMER");
  const admin = await bearer(request, "ADMIN");
  const { backendOrigin, identity } = isolatedSession();
  for (const outcome of ["conflict", "lost", "expired"] as const) {
    const row = await submit(request);
    const path = paths(row);
    const operator = outcome === "conflict" ? page : await context.newPage();
    await login(operator, "APPROVER", path.detail);
    await operator.getByRole("button", { name: "Review approval" }).click();
    let posts = 0;
    await operator.route(`**${path.approval}/approve`, async (route) => {
      posts += 1;
      if (outcome === "conflict") {
        expect(
          (await request.post(`${path.approval}/reject`, { headers: admin, data: {} })).status(),
        ).toBe(200);
      } else if (outcome === "expired") {
        expect(
          (
            await request.post(`${backendOrigin}/__playwright_expire_approval/${row.approval_id}`, {
              headers: { "X-Fixture-Identity": identity },
            })
          ).status(),
        ).toBe(204);
        const queue = await (await request.get("/api/v1/approvals", { headers: admin })).json();
        expect(queue.some((item: Pending) => item.approval_id === row.approval_id)).toBe(false);
      }
      const response = await route.fetch();
      expect(response.status()).toBe(outcome === "conflict" ? 409 : 200);
      if (outcome === "expired") expect((await response.json()).status).toBe("EXPIRED");
      if (outcome === "lost") await route.abort();
      else await route.fulfill({ response });
    });
    await operator.getByRole("button", { name: /Confirm .* approval/ }).click();
    if (outcome === "conflict") {
      await expect(operator.getByText(/decision conflicted with the recorded state/)).toBeVisible();
      await capture(operator, "14-conflict");
    } else if (outcome === "lost") {
      await expect(operator.getByText(/Decision outcome unknown/)).toBeVisible();
      await capture(operator, "15-decision-response-lost");
      await expect(operator.getByRole("button", { name: "Review rejection" })).toBeDisabled();
      await operator.getByRole("button", { name: "Refresh approval" }).click();
      await expect(operator.getByText("Approved", { exact: true }).first()).toBeVisible();
      await expect(operator.getByText(/Decision outcome unknown/)).toBeHidden();
      expect((await request.post(`${path.execution}/cancel`, { headers: customer })).status()).toBe(
        204,
      );
    } else {
      await expect(
        operator.getByText(/approval expired. The requested decision was not applied/),
      ).toBeVisible();
      await expect(operator.getByRole("heading", { name: "Approval recorded" })).toHaveCount(0);
      await capture(operator, "13-expired");
      expect((await request.post(`${path.execution}/resume`, { headers: customer })).status()).toBe(
        409,
      );
    }
    expect(posts).toBe(1);
  }
  const after = await state(request);
  expect(after).toEqual({
    ...before,
    approvals: before.approvals + 3,
    executions: before.executions + 3,
  });
  console.log("F8.1 conflict, lost decision and expiry", { before, after });
});

test("controlled exact refund presentation and resume 503 preserve uncertainty across remount", async ({
  page,
  request,
  context,
}) => {
  test.setTimeout(90_000);
  const row = await submit(request);
  const path = paths(row);
  const approver = await bearer(request, "APPROVER");
  const detail = await (await request.get(path.approval, { headers: approver })).json();
  await page.route(`**${path.approval}`, (route) =>
    route.fulfill({
      json: {
        ...detail,
        operation: "process_refund",
        payload: {
          operation: "process_refund",
          resource_id: row.approval_id,
          amount: "92233720368547758.07",
        },
      },
    }),
  );
  await login(page, "APPROVER", path.detail);
  await expect(page.getByText("92233720368547758.07", { exact: true })).toBeVisible();
  await capture(page, "07-exact-refund-controlled");
  expect(
    (await request.post(`${path.approval}/approve`, { headers: approver, data: {} })).status(),
  ).toBe(200);
  const owner = await context.newPage();
  let posts = 0;
  await owner.route(`**${path.execution}/resume`, (route) => {
    posts += 1;
    return route.fulfill({ status: 503, json: { detail: "Controlled unavailable response" } });
  });
  await login(owner, "CUSTOMER", path.customer);
  await owner.getByRole("button", { name: "Resume execution" }).click();
  await owner.getByRole("button", { name: "Confirm resume" }).click();
  await expect(owner.getByText(/Outcome unknown. The backend may have committed/)).toBeVisible();
  await owner.getByRole("link", { name: "Resolution workspace" }).click();
  await owner.goBack();
  await expect(owner.getByText(/A prior mutation outcome is unresolved/)).toBeVisible();
  await owner.getByRole("button", { name: "Refresh approval and execution" }).click();
  await expect(owner.getByText(/Seek authorized support before another action/)).toBeVisible();
  await expect(owner.getByRole("button", { name: "Resume execution" })).toBeDisabled();
  expect(posts).toBe(1);
  const customer = await bearer(request, "CUSTOMER");
  expect((await request.post(`${path.execution}/cancel`, { headers: customer })).status()).toBe(
    204,
  );
});

test("a lost cancellation reconciles and account replacement conceals the prior approval", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const before = await state(request);
  const row = await submit(request);
  const path = paths(row);
  await login(page, "CUSTOMER", path.customer);
  let posts = 0;
  await page.route(`**${path.execution}/cancel`, async (route) => {
    posts += 1;
    const response = await route.fetch();
    expect(response.status()).toBe(204);
    await route.abort();
  });
  await page.getByRole("button", { name: "Cancel execution" }).click();
  await page.getByRole("button", { name: "Confirm cancellation" }).click();
  await expect(page.getByText(/Outcome unknown. The backend may have committed/)).toBeVisible();
  await page.getByRole("button", { name: "Refresh approval and execution" }).click();
  await expect(
    page.getByRole("region", { name: "Execution outcome" }).getByText("Cancelled", { exact: true }),
  ).toBeVisible();
  expect(posts).toBe(1);
  expect(await state(request)).toEqual({
    ...before,
    approvals: before.approvals + 1,
    executions: before.executions + 1,
  });
  await login(page, "CUSTOMER_B", path.customer);
  await expect(page.getByText("Execution unavailable", { exact: true })).toBeVisible();
  await expect(page.getByText(row.approval_id, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancel execution" })).toHaveCount(0);
  const approvalReads = observe(page);
  await login(page, "CUSTOMER_B", path.detail);
  // A sign-in to a restricted destination first lands on the customer's overview.
  await expect(page.getByRole("heading", { name: "My Overview" })).toBeVisible();
  expect(approvalReads.started.some((entry) => entry.includes(path.approval))).toBe(false);
  await page.evaluate((destination) => {
    window.history.pushState(null, "", destination);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path.detail);
  await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();
  expect(approvalReads.started.some((entry) => entry.includes(path.approval))).toBe(false);
});
