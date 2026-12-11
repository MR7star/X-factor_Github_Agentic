import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

type Role = "CUSTOMER" | "APPROVER" | "ADMIN";
type MockOptions = {
  loginStatus?: number;
  roleForEmail?: (email: string) => Role;
  logoutStatus?: number;
};

async function mockAuthApi(page: Page, options: MockOptions = {}) {
  const observations = {
    email: "",
    password: "",
    profileAuthorization: "",
    profileCalls: 0,
    logoutCalls: 0,
  };
  await page.route("**/api/v1/auth/login", async (route) => {
    const request = route.request();
    const body = request.postDataJSON() as { email?: string; password?: string };
    observations.email = body.email ?? "";
    observations.password = body.password ?? "";
    if (options.loginStatus) {
      await route.fulfill({
        status: options.loginStatus,
        contentType: "application/json",
        body: JSON.stringify({
          detail:
            options.loginStatus === 429 ? "Too many login attempts." : "Invalid email or password.",
        }),
        headers: options.loginStatus === 429 ? { "Retry-After": "1" } : undefined,
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        access_token: `mock-token:${observations.email}`,
        token_type: "bearer",
        expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
      }),
    });
  });
  await page.route("**/api/v1/auth/me", async (route) => {
    observations.profileCalls += 1;
    observations.profileAuthorization = (await route.request().headerValue("authorization")) ?? "";
    const email = observations.profileAuthorization.replace("Bearer mock-token:", "");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: "1cf487b2-3c17-42e4-8b6b-b390b3dc512f",
        email,
        role: options.roleForEmail?.(email) ?? "CUSTOMER",
        customer_id: null,
      }),
    });
  });
  await page.route("**/api/v1/auth/logout", async (route) => {
    observations.logoutCalls += 1;
    await route.fulfill({ status: options.logoutStatus ?? 204 });
  });
  return observations;
}

function testPassword() {
  return `test-${randomUUID()}`;
}

async function signIn(page: Page, email: string, password = testPassword()) {
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("textbox", { name: "Password" }).fill(password);
  await page.getByRole("textbox", { name: "Password" }).press("Enter");
}

test("authenticates with the API profile, supports keyboard login and signs out", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const observations = await mockAuthApi(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");

  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  const password = ` ${randomUUID()} `;
  await signIn(page, "River@example.invalid", password);

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Welcome to your workspace." })).toBeVisible();
  await expect(page.getByText("river@example.invalid")).toBeVisible();
  await expect(page.getByText("Customer", { exact: true })).toBeVisible();
  expect(observations.email).toBe("river@example.invalid");
  expect(observations.password).toBe(password);
  expect(observations.profileAuthorization).toBe("Bearer mock-token:river@example.invalid");

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(observations.logoutCalls).toBe(1);
  expect(errors).toEqual([]);
});

test("shows invalid login and respects the backend rate-limit window", async ({ page }) => {
  const invalid = await mockAuthApi(page, { loginStatus: 401 });
  await page.goto("/login");
  await signIn(page, "customer@example.invalid", testPassword());
  await expect(page.getByRole("alert")).toHaveText("The email or password is incorrect.");
  expect(invalid.profileCalls).toBe(0);

  await page.unrouteAll({ behavior: "wait" });
  await mockAuthApi(page, { loginStatus: 429 });
  await page.reload();
  await signIn(page, "customer@example.invalid", testPassword());
  await expect(page.getByRole("alert")).toContainText("Too many sign-in attempts");
  const retryButton = page.getByRole("button", { name: /Wait 1s|Wait 0s/ });
  await expect(retryButton).toBeDisabled();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled({ timeout: 4_000 });
});

test("browser refresh requires reauthentication and does not restore a memory token", async ({
  page,
}) => {
  const observations = await mockAuthApi(page);
  await page.goto("/");
  await signIn(page, "river@example.invalid");
  await expect(page.getByText("river@example.invalid")).toBeVisible();
  expect(observations.profileCalls).toBe(1);

  await page.reload();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  expect(observations.profileCalls).toBe(1);
});

test("role routing denies customers and allows the backend-confirmed approver role", async ({
  page,
  context,
}) => {
  await mockAuthApi(page, {
    roleForEmail: (email) => (email.startsWith("approver") ? "APPROVER" : "CUSTOMER"),
  });
  await page.goto("/__auth-role-boundary");
  await signIn(page, "customer@example.invalid");
  await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();
  await expect(page.getByText(/does not have permission/)).toBeVisible();

  const approverPage = await context.newPage();
  await mockAuthApi(approverPage, {
    roleForEmail: (email) => (email.startsWith("approver") ? "APPROVER" : "CUSTOMER"),
  });
  await approverPage.goto("/__auth-role-boundary");
  await signIn(approverPage, "approver@example.invalid");
  await expect(approverPage.getByRole("heading", { name: "Approver role boundary" })).toBeVisible();
  await expect(approverPage.getByText(/grants no server permissions/)).toBeVisible();
});

test("switching accounts clears the previous account from the visible workspace", async ({
  page,
}) => {
  await mockAuthApi(page);
  await page.goto("/");
  await signIn(page, "river@example.invalid");
  await expect(page.getByText("river@example.invalid")).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();

  await signIn(page, "avery@example.invalid");
  await expect(page.getByText("avery@example.invalid")).toBeVisible();
  await expect(page.getByText("river@example.invalid")).toHaveCount(0);
  const persistedValues = await page.evaluate(() =>
    JSON.stringify({ local: localStorage, session: sessionStorage }),
  );
  expect(persistedValues).not.toContain("mock-token");
  expect(persistedValues).not.toContain("river@example.invalid");
});

test("login layout has no horizontal overflow at mobile and desktop widths in both themes", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email address").focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("textbox", { name: "Password" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Show password" })).toBeFocused();
  const showPasswordBounds = await page
    .getByRole("button", { name: "Show password" })
    .boundingBox();
  expect(showPasswordBounds?.height).toBeGreaterThanOrEqual(40);
  const signInBounds = await page.getByRole("button", { name: "Sign in" }).boundingBox();
  expect(signInBounds?.height).toBeGreaterThanOrEqual(44);

  for (const width of [375, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    const dimensions = await page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    expect(dimensions.scroll, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(
      dimensions.client + 1,
    );
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: "test-results/f2-login-dark.png", fullPage: true });
  await page.getByRole("combobox", { name: "Color theme" }).click();
  await page.getByRole("option", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.getByLabel("Email address")).toBeVisible();
  await page.screenshot({ path: "test-results/f2-login-light.png", fullPage: true });
  await page.getByRole("combobox", { name: "Color theme" }).click();
  await page.getByRole("option", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("authenticated landing is keyboard accessible and responsive in both themes", async ({
  page,
}) => {
  await mockAuthApi(page);
  await page.goto("/");
  await signIn(page, "admin@example.invalid");
  await expect(page.getByRole("heading", { name: "Welcome to your workspace." })).toBeVisible();

  const themeControl = page.getByRole("combobox", { name: "Color theme" });
  const signOut = page.getByRole("button", { name: "Sign out" });
  await themeControl.focus();
  await page.keyboard.press("Tab");
  await expect(signOut).toBeFocused();
  const signOutFocus = await signOut.evaluate((element) => ({
    keyboardFocused: element.matches(":focus-visible"),
    ring: getComputedStyle(element).boxShadow,
  }));
  expect(signOutFocus.keyboardFocused).toBe(true);
  expect(signOutFocus.ring).not.toBe("none");
  const signOutBounds = await signOut.boundingBox();
  expect(signOutBounds?.height).toBeGreaterThanOrEqual(40);

  await themeControl.click();
  await page.getByRole("option", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  for (const width of [375, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole("heading", { name: "Welcome to your workspace." })).toBeVisible();
    const dimensions = await page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    expect(
      dimensions.scroll,
      `authenticated horizontal overflow at ${width}px`,
    ).toBeLessThanOrEqual(dimensions.client + 1);
  }
  await themeControl.click();
  await page.getByRole("option", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("reduced-motion preference shortens interface transitions", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/login");
  const duration = await page
    .getByRole("button", { name: "Sign in" })
    .evaluate((element) => Number.parseFloat(getComputedStyle(element).transitionDuration));
  expect(duration).toBeLessThanOrEqual(0.00001);
});
