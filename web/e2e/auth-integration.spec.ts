import { expect, test } from "@playwright/test";

test("uses the same-origin Vite proxy for isolated FastAPI login, profile and token revocation", async ({
  page,
}) => {
  const email = process.env.F2_TEST_EMAIL;
  const password = process.env.F2_TEST_PASSWORD;
  const backendUrl = process.env.F2_TEST_BACKEND_URL;
  if (!email || !password || !backendUrl) {
    throw new Error("The isolated authentication fixture was invalid.");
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
  await expect(page.getByRole("heading", { name: "Welcome to your workspace." })).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
  await expect(page.getByText("Administrator", { exact: true })).toBeVisible();
  expect(profileRequests).toHaveLength(1);
  expect(profileRequests[0]).toMatch(/^Bearer\s+.+/);
  const authenticatedToken = profileRequests[0]?.replace(/^Bearer\s+/, "") ?? "";

  const logoutResponse = page.waitForResponse((response) =>
    response.url().endsWith("/api/v1/auth/logout"),
  );
  await page.getByRole("button", { name: "Sign out" }).click();
  expect((await logoutResponse).status()).toBe(204);
  await expect(page).toHaveURL(/\/login$/);
  const revoked = await page.request.get(`${backendUrl}/api/v1/auth/me`, {
    headers: { Authorization: `Bearer ${authenticatedToken}` },
  });
  expect(revoked.status()).toBe(401);
});
