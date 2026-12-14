import { test as base } from "@playwright/test";

type Fixture = {
  baseURL: string;
  backendOrigin: string;
  identity: string;
  email: string;
  password: string;
  accounts: Record<
    "CUSTOMER" | "CUSTOMER_B" | "APPROVER" | "APPROVER_EMPTY" | "ADMIN",
    { email: string; password: string }
  >;
};

export function isolatedSession(): Fixture {
  const config = process.env.XF_E2E_SESSION;
  if (!config) throw new Error("The isolated browser-test setup is missing.");
  const value = JSON.parse(config) as Fixture;
  if (
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(value.baseURL) ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(value.backendOrigin) ||
    !value.identity ||
    !value.email.endsWith("@example.test") ||
    !value.password ||
    ![
      value.accounts?.CUSTOMER?.email,
      value.accounts?.APPROVER?.email,
      value.accounts?.APPROVER_EMPTY?.email,
      value.accounts?.ADMIN?.email,
      value.accounts?.CUSTOMER_B?.email,
    ].every((email) => typeof email === "string" && email.endsWith("@example.test"))
  ) {
    throw new Error("The isolated browser-test configuration is invalid.");
  }
  return value;
}

export const test = base.extend({
  // Playwright requires object destructuring even when this fixture has no dependencies.
  // eslint-disable-next-line no-empty-pattern
  baseURL: async ({}, provide) => provide(isolatedSession().baseURL),
});
export { expect } from "@playwright/test";
