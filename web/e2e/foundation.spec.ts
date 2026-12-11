import { expect, test } from "@playwright/test";

test("foundation renders, supports theme switching and captures light/dark references", async ({
  page,
}) => {
  const errors: string[] = [];
  const consoleErrors: string[] = [];
  const externalRequests: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("request", (request) => {
    if (!request.url().startsWith("http://127.0.0.1:4173/")) {
      externalRequests.push(request.url());
    }
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/__design-system");
  await expect(
    page.getByRole("heading", { name: "A clear system for complex work." }),
  ).toBeVisible();
  await expect(page.getByText("Illustrative sample · not live data")).toBeVisible();
  await expect(page.getByText("Unknown status (UNKNOWN_FUTURE)")).toBeVisible();
  await page.screenshot({ path: "test-results/f1-dark.png", fullPage: true });

  await page.getByRole("combobox", { name: "Color theme" }).click();
  await page.getByRole("option", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.screenshot({ path: "test-results/f1-light.png", fullPage: true });
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(
    page.getByRole("heading", { name: "A clear system for complex work." }),
  ).toBeVisible();
  expect(errors).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(externalRequests).toEqual([]);
});

test("layout fits representative widths without horizontal page overflow", async ({ page }) => {
  for (const width of [375, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/__design-system");
    await expect(
      page.getByRole("heading", { name: "A clear system for complex work." }),
    ).toBeVisible();
    const widths = await page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    expect(widths.scroll, `document overflow at ${width}px`).toBeLessThanOrEqual(widths.client + 1);
  }
});

test("interactive dialog supports keyboard focus, Escape dismissal and returns focus", async ({
  page,
}) => {
  await page.goto("/__design-system");
  const trigger = page.getByRole("button", { name: "Open dialog" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Dialog pattern" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});
