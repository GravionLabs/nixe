// The settings on the phone (#1442): one column, the grouped list of pages first, then a page over the full
// width; nothing has to be scrolled sideways at 390 px. And the drawer and the edge swipe back (#1460).
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { scan } from "./a11y";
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
  const list = region.locator("hx-grouped-list");
  const title = page.locator("app-mobile-shell header span.title");
  const back = page.getByRole("button", { name: "Back", exact: true });
  await expect(list).toBeVisible();
  await expect(title).toHaveText("Settings");
  await expect(region.locator(".hx-settings-page")).toHaveCount(0);
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  const large = page.locator("app-mobile-shell .hx-mobile-shell-large-title");
  await expect(large).toHaveText("Settings");
  expect(await scan(page)).toEqual([]);

  const pages = list.locator("button .hx-list-row-label");
  const names = (await pages.allTextContents()).map((name) => name.trim());
  expect(names.length).toBeGreaterThan(3);
  for (const name of names) {
    await pages.getByText(name, { exact: true }).click();
    await expect(title).toHaveText(name);
    await expect(list).toBeHidden();
    // No box of the page reaches past the window, whether it scrolls or cuts off.
    const right = await region
      .locator(".hx-settings-page *")
      .evaluateAll((parts) => Math.max(...parts.map((el) => el.getBoundingClientRect().right)));
    expect(right, `${name} fits`).toBeLessThanOrEqual(391);
    expect(await overflow(page), `${name} does not scroll sideways`).toBeLessThanOrEqual(0);
    await back.click();
    await expect(list).toBeVisible();
  }

  await back.click();
  await expect(region).toBeHidden();
});

test("the drawer shows its commands as grouped lists", async ({ page }) => {
  await ready(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Menu" }).click();
  const drawer = page.locator("app-mobile-drawer");
  await expect(drawer.getByRole("button", { name: "Settings" })).toBeVisible();
  await drawer.locator(".vault-name").click();
  await expect(drawer.getByRole("button", { name: "Clone vault" })).toBeVisible();
  expect(await scan(page)).toEqual([]);
});

test.describe("with a finger", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("a swipe from the left edge goes back from a page and then out", async ({ page }) => {
    await page.goto("/");
    await page.locator("app-mobile-shell").waitFor();
    await page.getByRole("button", { name: "Menu" }).click();
    await page.locator("app-mobile-drawer").getByRole("button", { name: "Settings" }).click();
    const region = page.getByRole("region", { name: "Settings" });
    const list = region.locator("hx-grouped-list");
    await list.getByRole("button").first().click();
    await expect(list).toBeHidden();

    const touch = await page.context().newCDPSession(page);
    const swipe = async () => {
      const at = (type: "touchStart" | "touchMove" | "touchEnd", x?: number) =>
        touch.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: x === undefined ? [] : [{ x, y: 500 }],
        });
      await at("touchStart", 5);
      for (const x of [60, 160, 260, 330]) await at("touchMove", x);
      await at("touchEnd");
    };
    await swipe();
    await expect(list).toBeVisible();
    await swipe();
    await expect(region).toBeHidden();
    await expect(page.locator(".hx-mobile-shell-drawer")).toHaveCount(0);
  });
});
