import { mkdirSync } from "node:fs";
import { expect, isolatedSession, test } from "./fixtures";

test.use({ screenshot: "off" });

async function login(
  page: import("@playwright/test").Page,
  account: { email: string; password: string },
) {
  await page.goto("/");
  await page.getByLabel("Email address").fill(account.email);
  await page.getByRole("textbox", { name: "Password" }).fill(account.password);
  await page.getByRole("textbox", { name: "Password" }).press("Enter");
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
}

async function capture(page: import("@playwright/test").Page, name: string) {
  await page.screenshot({
    path: `test-results/f6/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
}

test("isolated FastAPI serves authorized policy metadata and genuine local FAISS evidence", async ({
  request,
}) => {
  const { accounts } = isolatedSession();
  expect((await request.get("/api/v1/policy/documents")).status()).toBe(401);
  expect(
    (await request.post("/api/v1/policy/search", { data: { query: "partial refund" } })).status(),
  ).toBe(401);
  for (const role of ["CUSTOMER", "APPROVER", "ADMIN"] as const) {
    const auth = await request.post("/api/v1/auth/login", { data: accounts[role] });
    expect(auth.status()).toBe(200);
    const token = (await auth.json()).access_token;
    const headers = { Authorization: `Bearer ${token}` };
    const readiness = await request.get("/api/v1/policy/readiness", { headers });
    expect(readiness.status()).toBe(200);
    expect((await readiness.json()).index_status).toBe("ready");
    const list = await request.get("/api/v1/policy/documents", { headers });
    expect(list.status()).toBe(200);
    const documents = await list.json();
    expect(documents).toHaveLength(5);
    const refund = documents.find((row) => row.policy_identifier === "TEST-REFUND-001");
    expect(refund).toBeTruthy();
    const detail = await request.get(`/api/v1/policy/documents/${refund.id}`, { headers });
    expect(detail.status()).toBe(200);
    expect((await detail.json()).sections[0].text).toContain("partial refund");
    const search = await request.post("/api/v1/policy/search", {
      headers,
      data: { query: "partial refund captured payment" },
    });
    expect(search.status()).toBe(200);
    const body = await search.json();
    expect(body.retrieval_status).toBe("matched");
    expect(body.results.some((row) => row.policy_identifier === "TEST-REFUND-001")).toBe(true);
    expect(body.results.every((row) => typeof row.score === "number" && row.score >= 0.15)).toBe(
      true,
    );
    expect(body.results.every((row) => row.chunk_identifier && row.section_identifier)).toBe(true);
    const noMatch = await request.post("/api/v1/policy/search", {
      headers,
      data: { query: "partial refund", category: "inventory" },
    });
    expect((await noMatch.json()).retrieval_status).toBe("no_match");
  }
});

test("policy workspace shows real evidence, source inspection, role access, and responsive states", async ({
  page,
}) => {
  mkdirSync("test-results/f6", { recursive: true });
  const { accounts, baseURL } = isolatedSession();
  const external: string[] = [];
  const searches: string[] = [];
  let libraryReads = 0;
  let documentReads = 0;
  let completedLibraryReads = 0;
  let completedDocumentReads = 0;
  page.on("request", (request) => {
    if (!request.url().startsWith(baseURL)) external.push(request.url());
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/policy/documents") libraryReads += 1;
    if (path.startsWith("/api/v1/policy/documents/")) documentReads += 1;
    if (path === "/api/v1/policy/search") searches.push(request.postData() ?? "");
  });
  page.on("requestfinished", async (request) => {
    const response = await request.response();
    const path = new URL(request.url()).pathname;
    if (response?.ok() && path === "/api/v1/policy/documents") completedLibraryReads += 1;
    if (response?.ok() && path.startsWith("/api/v1/policy/documents/")) completedDocumentReads += 1;
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, accounts.CUSTOMER);
  await page
    .getByRole("navigation", { name: "Application" })
    .getByRole("link", { name: "Policy Intelligence" })
    .click();
  await expect(page.getByRole("heading", { name: "Policy Intelligence" })).toBeVisible();
  await expect(page.getByText("Index available for retrieval.")).toBeVisible();
  await expect(page.getByText("Fictional refund guidance")).toBeVisible();
  await expect.poll(() => completedLibraryReads).toBe(1);
  expect(searches).toHaveLength(0);
  await capture(page, "workspace-dark");
  await capture(page, "library");
  await capture(page, "initial-search");
  await capture(page, "customer");
  await page.getByRole("combobox", { name: "Color theme" }).click();
  await page.getByRole("option", { name: "Light" }).click();
  await capture(page, "workspace-light");
  await page.getByLabel("Filter documents").fill("TEST-DISPUTE-001");
  await page.getByRole("button", { name: "Inspect document" }).first().click();
  await expect(page.getByRole("dialog")).toContainText("Disputed payments require review");
  expect(completedDocumentReads).toBe(1);
  await capture(page, "document-inspection");
  await page.getByRole("button", { name: "Close panel" }).click();
  await page.getByLabel("Filter documents").fill("");
  await page.getByLabel("Search policy passages").fill("partial refund captured payment");
  expect(searches).toHaveLength(0);
  await page.getByRole("button", { name: "Search policies" }).click();
  await expect(page.getByRole("region", { name: "Policy search results" })).toContainText(
    "Fictional refund guidance",
  );
  await page.getByText("Source details").first().click();
  await expect(page.getByText(/Similarity 0\./).first()).toBeVisible();
  expect(searches).toHaveLength(1);
  await capture(page, "search-results");
  await capture(page, "source-references");
  await capture(page, "expanded-evidence");
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await capture(page, "collapsed-sidebar");
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await page.getByLabel("Filter documents").fill("TEST-REFUND-001");
  await page.getByRole("button", { name: "Inspect document" }).first().click();
  await expect(page.getByRole("dialog")).toContainText(
    "<script>window.policyFixtureExecuted=true</script>",
  );
  expect(
    await page.evaluate(
      () => (window as Window & { policyFixtureExecuted?: boolean }).policyFixtureExecuted,
    ),
  ).toBeUndefined();
  await capture(page, "untrusted-content");
  await page.getByRole("button", { name: "Close panel" }).click();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() => scrollTo(0, 0));
  await capture(page, "mobile-workspace");
  await page.getByRole("region", { name: "Policy search results" }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/f6/mobile-evidence.png", animations: "disabled" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 768, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1024, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1920, height: 1000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await login(page, accounts.APPROVER);
  await page
    .getByRole("navigation", { name: "Application" })
    .getByRole("link", { name: "Policy Intelligence" })
    .click();
  await expect(page.getByText("Fictional refund guidance")).toBeVisible();
  expect(page.getByText("Results for “partial refund captured payment”")).toHaveCount(0);
  await capture(page, "approver");
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await login(page, accounts.ADMIN);
  await page
    .getByRole("navigation", { name: "Application" })
    .getByRole("link", { name: "Policy Intelligence" })
    .click();
  await expect(page.getByText("Fictional refund guidance")).toBeVisible();
  await capture(page, "administrator");
  expect(completedLibraryReads).toBe(3);
  expect(completedDocumentReads).toBe(2);
  expect(libraryReads).toBeGreaterThanOrEqual(completedLibraryReads);
  expect(documentReads).toBeGreaterThanOrEqual(completedDocumentReads);
  expect(searches).toHaveLength(1);
  expect(external).toEqual([]);
});

test("controlled policy failure states remain safe and never trigger automatic retries", async ({
  page,
}) => {
  mkdirSync("test-results/f6", { recursive: true });
  const { accounts } = isolatedSession();
  await login(page, accounts.ADMIN);
  await page
    .getByRole("navigation", { name: "Application" })
    .getByRole("link", { name: "Policy Intelligence" })
    .click();
  await expect(page.getByText("Fictional refund guidance")).toBeVisible();
  await page.route("**/api/v1/policy/search", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ retrieval_status: "no_match", results: [] }),
    });
  });
  await page.getByLabel("Search policy passages").fill("unmatched synthetic request");
  await page.getByRole("button", { name: "Search policies" }).click();
  await expect(page.getByText("No relevant passages")).toBeVisible();
  await capture(page, "no-results");
  await page.unrouteAll();
  let calls = 0;
  await page.route("**/api/v1/policy/search", async (route) => {
    calls += 1;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ retrieval_status: "unavailable", results: [] }),
    });
  });
  await page.getByLabel("Search policy passages").fill("provider unavailable test");
  await page.getByRole("button", { name: "Search policies" }).click();
  await expect(page.getByText("Retrieval unavailable")).toBeVisible();
  await capture(page, "provider-failure");
  await capture(page, "retry-state");
  expect(calls).toBe(1);
  await page.unrouteAll();
  await page.route("**/api/v1/policy/readiness", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "unavailable",
        retrieval_mode: "demo",
        index_status: "missing",
        index_ready: false,
        embedding_provider: "fake",
        embedding_model: "fake-hash-v1",
        embedding_dimension: 384,
        embedding_configuration: "configured",
        embedding_connectivity: "not_applicable",
      }),
    });
  });
  await page.getByRole("button", { name: "Refresh policy availability" }).click();
  await expect(page.getByText("No policy index is available.")).toBeVisible();
  await capture(page, "index-unavailable");
  await page.unrouteAll();
  let delayedCancelled = false;
  let releaseDelayed: (() => void) | undefined;
  await page.route("**/api/v1/policy/search", async (route) => {
    await new Promise<void>((resolve) => {
      releaseDelayed = resolve;
    });
    if (delayedCancelled) return;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ retrieval_status: "no_match", results: [] }),
    });
  });
  await page.getByLabel("Search policy passages").fill("slow policy query");
  await page.getByRole("button", { name: "Search policies" }).click();
  await expect.poll(() => typeof releaseDelayed).toBe("function");
  await capture(page, "search-loading");
  await page.getByRole("button", { name: "Cancel search" }).click();
  delayedCancelled = true;
  releaseDelayed?.();
  await expect(page.getByRole("heading", { name: "Search cancelled" })).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.route("**/api/v1/policy/readiness", async (route) => {
    await route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({ detail: "Forbidden" }),
    });
  });
  await page.getByRole("button", { name: "Refresh policy availability" }).click();
  await expect(page.getByText("Policy access unavailable")).toBeVisible();
  await expect(page.getByText("Fictional refund guidance")).toHaveCount(0);
});
