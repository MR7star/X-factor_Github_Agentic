import { expect, isolatedSession, test } from "./fixtures";

test.use({ screenshot: "off" });

test("uses the same-origin Vite proxy for isolated FastAPI login, profile and token revocation", async ({
  page,
}) => {
  const { email, password, backendOrigin, identity, baseURL } = isolatedSession();
  const proof = await page.request.get(`${baseURL}/__playwright_identity`, {
    maxRedirects: 0,
    timeout: 3_000,
  });
  if (!proof.ok() || (await proof.text()) !== identity) {
    throw new Error("The isolated FastAPI identity could not be verified before login.");
  }

  const profileRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/v1/auth/me")) {
      profileRequests.push(request.headers().authorization ?? "");
    }
  });

  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Email address").fill(email);
  const passwordField = page.getByRole("textbox", { name: "Password" });
  await passwordField.fill(password);
  const loginResponse = page.waitForResponse(
    (response) => response.url().endsWith("/api/v1/auth/login"),
    { timeout: 10_000 },
  );
  let response: Awaited<typeof loginResponse>;
  try {
    await passwordField.press("Enter");
    response = await loginResponse;
  } catch {
    await page.reload().catch(() => undefined);
    throw new Error("The isolated authentication request did not complete.");
  }
  if (!response.ok()) {
    await page.reload();
    expect(response.status()).toBe(200);
  }
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  const account = page.getByRole("region", { name: "Your account" });
  await expect(account.getByText(email)).toBeVisible();
  await expect(account.getByText("Administrator", { exact: true })).toBeVisible();
  expect(profileRequests).toHaveLength(1);
  expect(profileRequests[0]).toMatch(/^Bearer\s+.+/);
  const authenticatedToken = profileRequests[0]?.replace(/^Bearer\s+/, "") ?? "";

  const logoutResponse = page.waitForResponse((response) =>
    response.url().endsWith("/api/v1/auth/logout"),
  );
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  expect((await logoutResponse).status()).toBe(204);
  await expect(page).toHaveURL(/\/login$/);
  const revoked = await page.request.get(`${backendOrigin}/api/v1/auth/me`, {
    headers: { Authorization: `Bearer ${authenticatedToken}` },
  });
  expect(revoked.status()).toBe(401);
});
