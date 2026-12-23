import { mkdirSync } from "node:fs";
import type { Page, APIRequestContext } from "@playwright/test";
import { expect, isolatedSession, test } from "./fixtures";

test.use({ screenshot: "off" });

async function token(request: APIRequestContext, account: { email: string; password: string }) {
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
async function navigate(page: Page, path: string) {
  await page.evaluate((next) => {
    window.history.pushState({}, "", next);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
}
async function capture(page: Page, name: string) {
  mkdirSync("test-results/f7.2", { recursive: true });
  await page.screenshot({
    path: `test-results/f7.2/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
}

test("actual audit history is sequenced, scoped and read only in the execution workspace", async ({
  page,
  request,
}) => {
  const { accounts, baseURL } = isolatedSession();
  const owner = await token(request, accounts.CUSTOMER);
  const submit = async (text: string) => {
    const response = await request.post("/api/v1/executions", {
      headers: owner,
      data: { request: text },
      timeout: 90_000,
    });
    expect(response.status()).toBe(201);
    return await response.json();
  };
  const completed = await submit("What is the status of my most recent order?");
  const paused = await submit("A damaged product needs replacement on E2E-A-0.");
  expect(completed.status).toBe("COMPLETED");
  expect(paused.status).toBe("PAUSED_FOR_APPROVAL");
  const history = await (
    await request.get(`/api/v1/audit/executions/${paused.execution_id}`, { headers: owner })
  ).json();
  expect(history.timeline.some((row) => row.event_type === "TOOL_PROPOSED")).toBe(true);
  expect(history.timeline.some((row) => row.event_type === "APPROVAL_REQUESTED")).toBe(true);
  const events = history.timeline.map((row) => row.sequence_number);
  expect(events).toEqual([...events].sort((a, b) => a - b));
  const reads: string[] = [];
  const mutations: string[] = [];
  const external: string[] = [];
  page.on("request", (entry) => {
    if (!entry.url().startsWith(baseURL)) external.push(entry.url());
    const path = new URL(entry.url()).pathname;
    if (path.includes("/executions/")) {
      if (entry.method() === "GET") reads.push(path);
      else mutations.push(`${entry.method()} ${path}`);
    }
    if (path === "/api/v1/executions" && entry.method() === "POST")
      mutations.push("execution POST");
  });
  await login(page, accounts.CUSTOMER);
  await navigate(page, `/resolution/executions/${completed.execution_id}`);
  await expect(page.getByLabel(`execution ID: ${completed.execution_id}`)).toBeVisible();
  await expect(page.getByText("Agent activity and technical log", { exact: true })).toBeVisible();
  if (!(await page.getByRole("heading", { name: "Recorded activity" }).isVisible()))
    await page.getByText("Agent activity and technical log", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Recorded activity" })).toBeVisible();
  await capture(page, "01-customer-overview-dark");
  await capture(page, "03-completed-timeline");
  await page.getByRole("combobox", { name: "Color theme" }).click();
  await page.getByRole("option", { name: "Light" }).click();
  await capture(page, "02-customer-overview-light");
  await navigate(page, `/resolution/executions/${paused.execution_id}`);
  await expect(page.getByLabel(`execution ID: ${paused.execution_id}`)).toBeVisible();
  await expect(page.getByText("Agent activity and technical log", { exact: true })).toBeVisible();
  if (!(await page.getByRole("heading", { name: "Recorded activity" }).isVisible()))
    await page.getByText("Agent activity and technical log", { exact: true }).click();
  await expect(page.getByText("Approval requested", { exact: true })).toBeVisible();
  await capture(page, "04-approval-paused-timeline");
  await capture(page, "05-recorded-tool-activity");
  const beforeMetadata = reads.length;
  const inspector = page.getByText("Inspect recorded event metadata").first();
  await inspector.click();
  expect(reads.length).toBe(beforeMetadata);
  await capture(page, "06-sanitized-metadata");
  await capture(page, "08-recorded-workflow");
  await capture(page, "09-repeated-recorded-events");
  await capture(page, "10-approval-checkpoint");
  await capture(page, "11-recovery-equivalent");
  await page.setViewportSize({ width: 375, height: 900 });
  await capture(page, "17-mobile-overview");
  await capture(page, "18-mobile-timeline");
  await capture(page, "19-mobile-metadata");
  for (const width of [375, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 950 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await capture(page, "20-collapsed-sidebar");
  const before = reads.length;
  await page.getByRole("button", { name: "Refresh status" }).click();
  await expect.poll(() => reads.length).toBe(before + 3);
  console.log("Execution visualization GET counts", {
    beforeRefresh: before,
    detail: reads.filter((path) => path.startsWith("/api/v1/executions/")).length,
    audit: reads.filter((path) => path.startsWith("/api/v1/audit/executions/")).length,
    verification: reads.filter((path) => path.startsWith("/api/v1/verification/executions/"))
      .length,
    metadataInspection: reads.length - beforeMetadata - 3,
    manualRefresh: reads.length - before,
  });
  expect(mutations).toEqual([]);
  expect(external).toEqual([]);
});

test("scoped operator views and controlled incomplete metadata states stay safe", async ({
  page,
  request,
}) => {
  const { accounts } = isolatedSession();
  const owner = await token(request, accounts.CUSTOMER);
  const created = await request.post("/api/v1/executions", {
    headers: owner,
    data: { request: "A damaged product needs replacement on E2E-A-0." },
    timeout: 90_000,
  });
  expect(created.status()).toBe(201);
  const id = (await created.json()).execution_id as string;
  const path = `/resolution/executions/${id}`;
  const auditPattern = `**/api/v1/audit/executions/${id}`;
  const signOut = async () => {
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: /Sign out/ }).click();
  };
  await login(page, accounts.CUSTOMER);
  await navigate(page, path);
  if (!(await page.getByRole("heading", { name: "Recorded activity" }).isVisible()))
    await page.getByText("Agent activity and technical log", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Recorded activity" })).toBeVisible();
  const audit = await (
    await request.get(`/api/v1/audit/executions/${id}`, { headers: owner })
  ).json();
  await page.route(auditPattern, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...audit, timeline: [] }),
    }),
  );
  await page.getByRole("button", { name: "Refresh status" }).click();
  await expect(page.getByText(/An empty trace does not establish/)).toBeVisible();
  await capture(page, "12-empty-history");
  await page.unroute(auditPattern);
  await page.route(auditPattern, (route) =>
    route.fulfill({ status: 503, contentType: "application/json", body: "{}" }),
  );
  await page.getByRole("button", { name: "Refresh status" }).click();
  await expect(page.getByText("Recorded activity unavailable")).toBeVisible();
  await capture(page, "13-timeline-service-failure");
  await page.unroute(auditPattern);
  const synthetic = {
    ...audit,
    timeline: [
      {
        event_id: "synthetic-safe-display",
        sequence_number: 1,
        event_type: "TOOL_RESULT",
        actor_category: "tool",
        occurred_at: null,
        metadata: {
          tool: "<script>window.auditFixtureExecuted=true</script>",
          success: false,
          policy_references: [
            { policy_identifier: "TEST-LONG-" + "A".repeat(300), version: "1", excerpt: "private" },
          ],
          raw_output: "private",
          amount_cents: 9007199254740992,
        },
      },
    ],
  };
  await page.route(auditPattern, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(synthetic),
    }),
  );
  await page.getByRole("button", { name: "Refresh status" }).click();
  await expect(page.getByText("Tool result recorded")).toBeVisible();
  await page.getByText("Inspect recorded event metadata").click();
  await expect(page.getByText("<script>window.auditFixtureExecuted=true</script>")).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as Window & { auditFixtureExecuted?: boolean }).auditFixtureExecuted,
    ),
  ).toBeUndefined();
  expect(await page.getByText("private").count()).toBe(0);
  await capture(page, "07-nested-sanitized-metadata");
  await capture(page, "21-long-event-metadata");
  await capture(page, "22-safe-synthetic-content");
  await page.unroute(auditPattern);
  await signOut();
  await login(page, accounts.CUSTOMER_B);
  await navigate(page, path);
  await expect(page.getByText("Execution unavailable")).toBeVisible();
  await capture(page, "14-concealed-execution");
  await signOut();
  await login(page, accounts.APPROVER);
  await navigate(page, path);
  if (!(await page.getByRole("heading", { name: "Recorded activity" }).isVisible()))
    await page.getByText("Agent activity and technical log", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Recorded activity" })).toBeVisible();
  await capture(page, "15-assigned-approver");
  await signOut();
  await login(page, accounts.ADMIN);
  await navigate(page, path);
  if (!(await page.getByRole("heading", { name: "Recorded activity" }).isVisible()))
    await page.getByText("Agent activity and technical log", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Recorded activity" })).toBeVisible();
  await capture(page, "16-administrator");
});
