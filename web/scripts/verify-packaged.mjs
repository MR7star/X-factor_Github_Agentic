/** Verify a disposable Compose release through its published React origin. */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const project = process.env.XF_COMPOSE_PROJECT;
const envFile = process.env.XF_COMPOSE_ENV_FILE;
const docker = process.env.XF_DOCKER_EXECUTABLE || "docker";
const origin = process.env.XF_PACKAGED_BASE_URL || "http://127.0.0.1:8080";

if (!/^xfactor-f12-[0-9a-f]{8}$/.test(project || "") || !envFile) {
  throw new Error("Use a dedicated xfactor-f12-<8 hex> Compose project and env file.");
}
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) {
  throw new Error("Packaged verification must use a loopback HTTP origin.");
}

const output = path.join(root, "web/test-results/f12");
mkdirSync(output, { recursive: true });

function runDocker(args, input = "") {
  return new Promise((resolve, reject) => {
    const child = spawn(docker, ["compose", "--env-file", envFile, "-p", project, ...args], {
      cwd: root,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (part) => (stdout += part));
    child.stderr.setEncoding("utf8").on("data", (part) => (stderr += part));
    child.once("error", reject);
    child.once("close", (code) =>
      code === 0
        ? resolve(stdout.trim())
        : reject(new Error(`Compose exec failed (${code}): ${stderr.trim()}`)),
    );
    child.stdin.end(input);
  });
}

async function request(url, { token, method = "GET", body } = {}) {
  const response = await fetch(`${origin}${url}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120_000),
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { response, data };
}

function status(actual, expected, label) {
  if (actual.response.status !== expected) {
    throw new Error(`${label}: expected HTTP ${expected}, received ${actual.response.status}.`);
  }
  return actual.data;
}

async function loginApi(account) {
  const data = status(
    await request("/api/v1/auth/login", {
      method: "POST",
      body: { email: account.email, password: account.password },
    }),
    200,
    `login ${account.role}`,
  );
  const me = status(await request("/api/v1/auth/me", { token: data.access_token }), 200, "profile");
  if (me.role !== account.role) throw new Error(`Unexpected ${account.role} profile role.`);
  return data.access_token;
}

async function loginBrowser(page, account, target = "/") {
  await page.goto(`${origin}${target}`);
  await page.getByLabel("Email address").fill(account.email);
  await page.getByRole("textbox", { name: "Password" }).fill(account.password);
  await page.getByRole("textbox", { name: "Password" }).press("Enter");
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
}

async function shot(page, name) {
  await page.screenshot({
    path: path.join(output, `${name}.png`),
    fullPage: true,
    animations: "disabled",
  });
}

async function provision(role, email, password, args = []) {
  // Compose -T closes the TTY; getpass reads this one-time password from stdin.
  await runDocker(
    [
      "exec",
      "-T",
      "backend",
      "python",
      "-m",
      "backend.provision_account",
      "--email",
      email,
      "--role",
      role,
      ...args,
    ],
    `${password}\n`,
  );
}

const browser = await chromium.launch();
const externalRequests = [];
const browserErrors = [];
try {
  const health = await request("/health");
  status(health, 200, "health");
  status(await request("/health/ready"), 200, "database readiness");
  const html = status(await request("/"), 200, "React root");
  if (typeof html !== "string" || !html.includes("/assets/"))
    throw new Error("React assets were not served.");
  status(await request("/requests"), 200, "direct SPA navigation");
  status(await request("/api/v1/resources/orders"), 401, "anonymous order read");
  status(await request("/docs"), 404, "public API docs restriction");
  for (const header of [
    "content-security-policy",
    "x-content-type-options",
    "x-frame-options",
    "referrer-policy",
  ]) {
    if (!health.response.headers.has(header)) throw new Error(`Missing ${header} header.`);
  }

  const ids = (
    await runDocker([
      "exec",
      "-T",
      "backend",
      "python",
      "-c",
      "from backend.seed_demo import DEMO_CUSTOMER_IDS; print(*DEMO_CUSTOMER_IDS)",
    ])
  ).split(/\s+/);
  if (ids.length !== 2) throw new Error("DEMO customer IDs were unavailable.");
  const suffix = project.slice(-8);
  const account = (role, label) => ({
    role,
    email: `f12-${label}-${suffix}@example.test`,
    password: randomBytes(24).toString("base64url"),
  });
  const river = account("CUSTOMER", "river");
  const avery = account("CUSTOMER", "avery");
  const approver = account("APPROVER", "approver");
  const unassigned = account("APPROVER", "unassigned");
  const admin = account("ADMIN", "admin");
  await provision(river.role, river.email, river.password, ["--customer-id", ids[0]]);
  await provision(avery.role, avery.email, avery.password, ["--customer-id", ids[1]]);
  await provision(approver.role, approver.email, approver.password, [
    "--scope-customer-id",
    ids[0],
    "--scope-customer-id",
    ids[1],
  ]);
  await provision(unassigned.role, unassigned.email, unassigned.password, [
    "--scope-customer-id",
    ids[1],
  ]);
  await provision(admin.role, admin.email, admin.password);

  const [riverToken, averyToken, approverToken, unassignedToken, adminToken] = await Promise.all([
    loginApi(river),
    loginApi(avery),
    loginApi(approver),
    loginApi(unassigned),
    loginApi(admin),
  ]);
  const orders = status(
    await request("/api/v1/resources/orders", { token: riverToken }),
    200,
    "River orders",
  );
  const replaceOrder = orders.find((item) => item.order_number === "DEMO-ORDER-REPLACE");
  if (!replaceOrder) throw new Error("Seeded replacement order is missing.");
  status(
    await request(`/api/v1/resources/orders/${replaceOrder.id}`, { token: averyToken }),
    404,
    "cross-customer order read",
  );
  status(
    await request("/api/v1/resources/products", { token: riverToken }),
    403,
    "customer product list",
  );
  const policy = status(
    await request("/api/v1/policy/readiness", { token: riverToken }),
    200,
    "policy readiness",
  );
  if (!policy.index_ready) throw new Error(`Policy index is ${policy.index_status}.`);
  for (const token of [riverToken, approverToken, adminToken]) {
    status(await request("/api/v1/dashboard/summary", { token }), 200, "role dashboard");
  }
  const beforeInventory = status(
    await request("/api/v1/resources/inventory", { token: adminToken }),
    200,
    "inventory before",
  );
  const beforeReplacements = status(
    await request("/api/v1/resources/replacements", { token: adminToken }),
    200,
    "replacements before",
  );

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  context.on("page", (page) => {
    page.on("console", (message) => {
      if (message.type() === "error" && /Content Security Policy/i.test(message.text())) {
        browserErrors.push(message.text());
      }
    });
    page.on("pageerror", (error) => browserErrors.push(error.message));
  });
  await context.route("**/*", (route) => {
    if (new URL(route.request().url()).origin !== origin) {
      externalRequests.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  const customerPage = await context.newPage();
  await customerPage.goto(origin);
  await shot(customerPage, "01-login");
  await loginBrowser(customerPage, river);
  await shot(customerPage, "02-customer-dashboard");
  await loginBrowser(customerPage, river, "/resolution");
  await expect(customerPage.getByLabel("Issue description")).toBeVisible();
  await shot(customerPage, "03-resolution-workspace");
  await customerPage
    .getByLabel("Issue description")
    .fill("A damaged product needs replacement on DEMO-ORDER-REPLACE.");
  await customerPage.getByRole("button", { name: "Review request" }).click();
  const submitted = customerPage.waitForResponse(
    (res) => res.url().endsWith("/api/v1/executions") && res.request().method() === "POST",
  );
  await customerPage.getByRole("button", { name: "Confirm and submit" }).click();
  const result = await submitted;
  if (result.status() !== 201)
    throw new Error(`Resolution submission returned ${result.status()}.`);
  const execution = await result.json();
  if (execution.status !== "PAUSED_FOR_APPROVAL" || !execution.approval_id) {
    throw new Error(`Replacement did not pause for approval: ${execution.status}.`);
  }
  await customerPage.getByRole("link", { name: "View execution record" }).click();
  await shot(customerPage, "04-paused-execution");

  const operatorPage = await context.newPage();
  await loginBrowser(operatorPage, approver);
  await shot(operatorPage, "05-approver-dashboard");
  await loginBrowser(operatorPage, approver, "/approvals");
  await expect(
    operatorPage.getByRole("link", { name: execution.approval_id, exact: true }),
  ).toBeVisible();
  await shot(operatorPage, "06-approval-center");
  status(
    await request(`/api/v1/approvals/${execution.approval_id}`, { token: unassignedToken }),
    404,
    "unassigned approver read",
  );
  await operatorPage.getByRole("link", { name: execution.approval_id, exact: true }).click();
  await operatorPage.getByRole("button", { name: "Review approval" }).click();
  await operatorPage.getByRole("button", { name: /Confirm .* approval/ }).click();
  await expect(
    operatorPage.getByText(/Approval recorded\. The customer can separately resume/),
  ).toBeVisible();
  const approved = status(
    await request(`/api/v1/approvals/${execution.approval_id}`, { token: approverToken }),
    200,
    "approved record",
  );
  if (approved.status !== "APPROVED") throw new Error("Approval status was not persisted.");
  await customerPage.getByRole("button", { name: "Refresh approval and execution" }).click();
  await customerPage.getByRole("button", { name: "Resume execution" }).click();
  await customerPage.getByRole("button", { name: "Confirm resume" }).click();
  await expect(customerPage.getByText("Verified", { exact: true })).toBeVisible();
  await shot(customerPage, "07-verified-replacement");

  const completed = status(
    await request(`/api/v1/executions/${execution.execution_id}`, { token: riverToken }),
    200,
    "completed execution",
  );
  if (completed.status !== "COMPLETED") throw new Error("Execution did not complete.");
  const replacements = status(
    await request("/api/v1/resources/replacements", { token: adminToken }),
    200,
    "replacements after",
  );
  if (replacements.length !== beforeReplacements.length + 1)
    throw new Error("Expected exactly one replacement.");
  const afterInventory = status(
    await request("/api/v1/resources/inventory", { token: adminToken }),
    200,
    "inventory after",
  );
  const sum = (rows, field) =>
    rows.filter((r) => r.sku === "DEMO-HEADSET").reduce((total, row) => total + row[field], 0);
  if (
    sum(afterInventory, "available") !== sum(beforeInventory, "available") - 1 ||
    sum(afterInventory, "reserved") !== sum(beforeInventory, "reserved") + 1
  ) {
    throw new Error("Replacement inventory effects were not persisted exactly once.");
  }
  const verification = status(
    await request(`/api/v1/verification/executions/${execution.execution_id}`, {
      token: riverToken,
    }),
    200,
    "independent verification",
  );
  if (
    !verification.results.some(
      (row) => row.status === "VERIFIED" && row.verification_type === "REPLACEMENT",
    )
  ) {
    throw new Error("A verified replacement attempt was not persisted.");
  }
  const audit = status(
    await request(`/api/v1/audit/executions/${execution.execution_id}`, { token: riverToken }),
    200,
    "audit history",
  );
  if (!audit.timeline.some((row) => row.event_type === "OPERATION_COMMITTED")) {
    throw new Error("The committed operation is missing from audit history.");
  }
  for (const [label, value] of [
    ["audit", audit],
    ["verification", verification],
  ]) {
    if (
      /idempotency_key|canonical_payload_json|raw_output|call_id|trusted_approver_id/i.test(
        JSON.stringify(value),
      )
    ) {
      throw new Error(`${label} exposed an internal evidence field.`);
    }
  }
  status(
    await request(`/api/v1/verification/executions/${execution.execution_id}`, {
      token: averyToken,
    }),
    404,
    "cross-customer verification",
  );
  status(
    await request(`/api/v1/audit/executions/${execution.execution_id}`, { token: unassignedToken }),
    404,
    "unassigned approver audit",
  );

  await loginBrowser(customerPage, river, "/requests");
  await expect(customerPage.getByRole("main")).toContainText(execution.execution_id);
  await shot(customerPage, "08-execution-history");
  await loginBrowser(customerPage, river, `/verification?execution=${execution.execution_id}`);
  await expect(
    customerPage.getByRole("list", { name: "Loaded verification outcomes" }),
  ).toContainText("1 verified loaded attempts");
  await shot(customerPage, "09-verification-center");
  await loginBrowser(customerPage, river, `/audit?execution=${execution.execution_id}`);
  await expect(customerPage.getByRole("main")).toContainText("OPERATION_COMMITTED");
  await shot(customerPage, "10-audit-center");

  const adminPage = await context.newPage();
  await loginBrowser(adminPage, admin);
  await shot(adminPage, "11-administrator-dashboard");
  await customerPage.setViewportSize({ width: 375, height: 900 });
  if (await customerPage.evaluate(() => globalThis.document.documentElement.scrollWidth > 375)) {
    throw new Error("The mobile workflow has horizontal page overflow.");
  }
  await shot(customerPage, "12-mobile-audit");
  await customerPage.getByRole("button", { name: "Account menu" }).click();
  await customerPage.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(customerPage.getByLabel("Email address")).toBeVisible();
  if (externalRequests.length) throw new Error("The browser attempted an external request.");
  if (browserErrors.length)
    throw new Error(`Browser security/runtime errors: ${browserErrors.join("; ")}`);
  await context.close();
  console.log(
    `Packaged DEMO passed: one replacement, inventory -1/+1, independent verification, audit, role scope, 12 screenshots; execution ${execution.execution_id}.`,
  );
} finally {
  await browser.close();
}
