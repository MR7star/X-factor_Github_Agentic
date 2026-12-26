import { randomUUID } from "node:crypto";
import { expect, isolatedSession, test } from "./fixtures";

test("new customer signs up, signs in and starts with no existing enterprise records", async ({
  page,
}) => {
  const email = `new-${randomUUID()}@example.test`;
  const password = `Signup-${randomUUID()}`;
  let signupRequests = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/v1/auth/signup")) signupRequests += 1;
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/login");
  await page.getByRole("link", { name: "Sign up" }).click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await page.getByLabel("Full name").fill("New Test Customer");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(`${password}-different`);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("alert")).toContainText("The passwords do not match");
  expect(signupRequests).toBe(0);
  await page.getByLabel("Confirm password").fill(password);
  const response = page.waitForResponse((res) => res.url().endsWith("/api/v1/auth/signup"));
  await page.getByRole("button", { name: "Create account" }).click();
  expect((await response).status()).toBe(201);
  await expect(page.getByRole("status")).toContainText("Account created");
  await expect(page.getByLabel("Email address")).toHaveValue(email);
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "My Overview" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Recent orders" })).toContainText("No orders yet");
  await expect(page.getByText("No requests yet.")).toBeVisible();
  expect(signupRequests).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("a signup attempt cannot claim an existing customer identity", async ({ page }) => {
  const account = isolatedSession().accounts.CUSTOMER;
  const password = `Signup-${randomUUID()}`;
  await page.goto("/signup");
  await page.getByLabel("Full name").fill("Duplicate identity");
  await page.getByLabel("Email address").fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  const response = page.waitForResponse((res) => res.url().endsWith("/api/v1/auth/signup"));
  await page.getByRole("button", { name: "Create account" }).click();
  expect((await response).status()).toBe(409);
  await expect(page.getByRole("alert")).toContainText("already exists");
  await expect(page).toHaveURL(/\/signup$/);
});
