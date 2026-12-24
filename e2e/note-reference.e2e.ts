// The shortcut that writes the reference of the open note into the terminal (#1362), in the demo build.
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { ready, takeCalls } from "./steps";

const MOD = process.platform === "darwin" ? "Meta" : "Control";

/** What the app typed into the sessions since the last read. */
async function typed(page: Page): Promise<string[]> {
  return (await takeCalls(page, "terminal_write")).map((c) => String(c.args?.["data"]));
}

test("Mod+Alt+R writes @path of the open note into the terminal and focuses it", async ({
  page,
}) => {
  await ready(page);
  await page.getByRole("treeitem").filter({ hasText: "Daily" }).first().click();
  await page.getByRole("treeitem").filter({ hasText: "2026-11-21" }).first().click();
  await expect(page.getByRole("tab", { name: "2026-11-21", selected: true })).toBeVisible();

  // The terminal is on and hidden: the shortcut shows it. The demo has no agent, so the first tab is the shell.
  await page.evaluate(() => (window.__demoDialog = { ask: true }));
  await page.keyboard.press(`${MOD}+\``);
  const screen = page.getByRole("tabpanel", { name: "Terminal 1" });
  await expect(screen).toBeVisible();
  await page.getByRole("button", { name: "Hide terminal" }).click();
  await expect(screen).toBeHidden();
  await takeCalls(page);

  await page.getByRole("tab", { name: "2026-11-21" }).click();
  await page.keyboard.press(`${MOD}+Alt+R`);
  await expect(screen).toBeVisible();
  await expect.poll(() => typed(page)).toEqual(["@Daily/2026-11-21.md "]);
  await expect(page.locator(".xterm-helper-textarea").first()).toBeFocused();

  // With the focus in the terminal the shortcut does the same and does not reach the shell.
  // Every write counts: a key sequence of xterm would arrive before the reference.
  const seen: string[] = [];
  await page.keyboard.press(`${MOD}+Alt+R`);
  await expect
    .poll(async () => {
      seen.push(...(await typed(page)));
      return seen;
    })
    .toContain("@Daily/2026-11-21.md ");
  expect(seen).toEqual(["@Daily/2026-11-21.md "]);
});

test("the context menu of a file writes its reference into the terminal", async ({ page }) => {
  await ready(page);
  await page.evaluate(() => (window.__demoDialog = { ask: true }));
  await page.keyboard.press(`${MOD}+\``);
  await expect(page.getByRole("tabpanel", { name: "Terminal 1" })).toBeVisible();
  await takeCalls(page);

  await page.getByRole("treeitem").filter({ hasText: "Daily" }).first().click({ button: "right" });
  // The menu renders a frame after the click: before that an Escape reaches nothing and the menu
  // stays over the next row (#1866).
  const menu = page.getByRole("menu", { name: "File actions" });
  await expect(menu).toBeVisible();
  // A folder has no entry; a file has.
  await expect(menu.getByRole("menuitem", { name: /Reference in terminal/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await page.getByRole("treeitem").filter({ hasText: "Home" }).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: /Reference in terminal/ }).click();
  await expect.poll(() => typed(page)).toEqual(["@Home.md "]);
  await expect(page.locator(".xterm-helper-textarea").first()).toBeFocused();
});
