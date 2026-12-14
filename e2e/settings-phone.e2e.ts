// The settings on the phone (#1442): one column, the list of pages first, then a page over the full width.
// Nothing has to be scrolled sideways at 390 px.
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { ready } from "./steps";

/** The widest overflow of any box of the settings that would scroll sideways, in px. */
function overflow(page: Page) {
  return page.evaluate(() =>
    Math.max(
      document.documentElement.scrollWidth - window.innerWidth,
      ...[...document.querySelectorAll("app-settings, app-settings *")]
        .filter((el) => ["auto", "scroll"].includes(getComputedStyle(el).overflowX))
        .map((el) => el.scrollWidth - el.clientWidth),
    ),
  );
}

test("every settings page fits 390 px, and back goes to the list and then out", async ({
  page,
}) => {
  await ready(page);
  // The file tree `ready` waits for is only there before the window narrows to a phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("app-mobile-shell").waitFor();
  await page.keyboard.press("ControlOrMeta+,");
  const region = page.getByRole("region", { name: "Settings" });
  const tree = region.getByRole("tree", { name: "Settings" });
  const title = page.locator("app-mobile-shell header span.title");
  const back = page.getByRole("button", { name: "Back", exact: true });
  await expect(tree).toBeVisible();
  await expect(title).toHaveText("Settings");
  await expect(region.locator(".hx-settings-page")).toHaveCount(0);
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  const pages = tree.locator('[role="treeitem"][aria-level="2"] .hx-tree-node-label');
  const names = (await pages.allTextContents()).map((name) => name.trim());
  expect(names.length).toBeGreaterThan(3);
  for (const name of names) {
    await pages.getByText(name, { exact: true }).click();
    await expect(title).toHaveText(name);
    await expect(tree).toBeHidden();
    // No box of the page reaches past the window, whether it scrolls or cuts off.
    const right = await region
      .locator(".hx-settings-page *")
      .evaluateAll((parts) => Math.max(...parts.map((el) => el.getBoundingClientRect().right)));
    expect(right, `${name} fits`).toBeLessThanOrEqual(391);
    expect(await overflow(page), `${name} does not scroll sideways`).toBeLessThanOrEqual(0);
    await back.click();
    await expect(tree).toBeVisible();
  }

  await back.click();
  await expect(region).toBeHidden();
});
