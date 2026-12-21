// Hiding and showing the terminal panel (#674): its hide button, the status bar and the toolbar.
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { ready, takeCalls } from "./steps";

const toggle = (page: Page) => page.getByRole("button", { name: "Toggle terminal" });
const show = (page: Page) => page.getByRole("button", { name: "Show the terminal" });
const hide = (page: Page) => page.getByRole("button", { name: "Hide terminal" });

test("the terminal has no toolbar buttons while it is not enabled, the status bar shows it", async ({
  page,
}) => {
  await ready(page);
  await expect(page.getByRole("button", { name: "Toggle properties in document" })).toBeVisible();
  await expect(toggle(page)).toHaveCount(0);
  await expect(show(page)).toBeVisible();
  await expect(hide(page)).toHaveCount(0);
});

test("the panel is hidden and shown with its buttons, and the session lives on", async ({
  page,
}) => {
  await ready(page);
  // The first use asks to enable the terminal; the demo dialog says yes.
  await page.evaluate(() => (window.__demoDialog = { ask: true }));
  await page.keyboard.press("ControlOrMeta+`");
  const screen = page.getByRole("region", { name: "Terminal 1" });
  await expect(screen).toBeVisible();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
  await expect(show(page)).toHaveCount(0);
  await expect.poll(async () => (await takeCalls(page, "terminal_attach")).length).toBe(1);

  await hide(page).click();
  await expect(screen).toBeHidden();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");

  await expect(show(page)).toHaveAttribute("aria-keyshortcuts", /^(Control|Meta)\+`$/);
  await show(page).click();
  await expect(screen).toBeVisible();
  await expect(show(page)).toHaveCount(0);

  await toggle(page).click();
  await expect(screen).toBeHidden();
  await toggle(page).click();
  await expect(screen).toBeVisible();

  const calls = (await takeCalls(page)).map((c) => c.command);
  expect(calls).not.toContain("terminal_open");
  expect(calls).not.toContain("terminal_close");
});
