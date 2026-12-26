import { expect, test as base, type Page } from "@playwright/test";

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

// A document reload clears the in-memory session. Exercise the route guard
// in the current session, even for destinations missing from the role's menu.
export async function navigateInSession(page: Page, path: string) {
  await page.evaluate((destination) => {
    window.history.pushState(null, "", destination);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
}

export async function openActivityLog(page: Page, eventName: string) {
  // The workspace collapses longer histories on entry.
  const log = page.getByText("Agent activity and technical log", { exact: true });
  await expect(log).toBeVisible();
  // Refresh may still be displaying the previous, empty timeline.
  const event = page.getByText(eventName, { exact: true }).first();
  await expect(event).toBeAttached();
  const activity = page.getByRole("heading", { name: "Recorded activity", exact: true });
  if (!(await activity.isVisible())) await log.press("Enter");
  await expect(activity).toBeVisible();
}

export { expect };
