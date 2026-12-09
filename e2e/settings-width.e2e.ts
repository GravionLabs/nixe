// The settings tab is helix's hx-settings-view (#730): a search and the tree of groups and pages beside the
// page. It keeps to the window (#544), its custom rows (shortcut, token, locations) work and line up (#722).
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { ready } from "./steps";

async function openSettings(page: Page) {
  await ready(page);
  await page.keyboard.press("ControlOrMeta+,");
  const region = page.getByRole("region", { name: "Settings" });
  await expect(region).toBeVisible();
  return region;
}

/** Opens a page of the settings tree by its title and waits for its breadcrumb. */
async function openPage(region: ReturnType<Page["getByRole"]>, title: string) {
  await region
    .getByRole("tree", { name: "Settings" })
    .getByRole("treeitem", { name: title, exact: true })
    .click();
  await expect(region.locator(".hx-settings-header h1")).toContainText(`› ${title}`);
}

for (const width of [1920, 1280, 720]) {
  test(`the settings view keeps to a ${width} px window`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const region = await openSettings(page);
    const search = region.getByRole("searchbox", { name: "Search settings" });
    // Opening the tab focuses the search field.
    await expect(search).toBeFocused();
    // The search sits above the tree, in the left column; the page is beside it.
    const field = await search.boundingBox();
    const tree = await region.getByRole("tree", { name: "Settings" }).boundingBox();
    expect(field!.y + field!.height).toBeLessThanOrEqual(tree!.y);
    const main = await region.locator(".hx-settings-page").boundingBox();
    expect(main!.x).toBeGreaterThan(field!.x + field!.width);
    const dialog = await region.boundingBox();
    for (const row of await region.locator(".hx-settings-item").all()) {
      const box = await row.boundingBox();
      if (box) expect(box.x + box.width).toBeLessThanOrEqual(dialog!.x + dialog!.width + 1);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  });
}

test("the Appearance page has helix's Theme and Fonts, then Notes, Themes and snippets and Toolbar", async ({
  page,
}) => {
  const region = await openSettings(page);
  await expect(region.locator(".hx-settings-header h1")).toContainText(
    "Appearance & Behavior › Appearance",
  );
  await expect(region.locator(".hx-settings-page h2")).toHaveText([
    "Theme",
    "Fonts",
    "Notes",
    "Themes and snippets",
    "Toolbar",
  ]);
  // The segmented Light/Dark/System switches the mode at once.
  await region.getByRole("button", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveClass(/app-dark/);
  await region.getByRole("button", { name: "Light", exact: true }).click();
  await expect(page.locator("html")).not.toHaveClass(/app-dark/);
});

test("the search finds the access token by keychain and opens its page", async ({ page }) => {
  const region = await openSettings(page);
  await region.getByRole("searchbox", { name: "Search settings" }).fill("keychain");
  const tree = region.getByRole("tree", { name: "Settings" });
  await expect(tree.locator(".hx-tree-node-label")).toHaveText(["Sync & Tools", "Sync"]);
  await tree.getByRole("treeitem", { name: "Sync", exact: true }).click();
  await expect(region.locator("app-git-token-setting")).toBeVisible();
});

test("a recording shortcut has the focus and Escape ends it", async ({ page }) => {
  const region = await openSettings(page);
  await openPage(region, "Shortcuts");
  const chip = region.locator("button.key").first();
  await chip.click();
  const recorder = region.locator("button.key.recording");
  await expect(recorder).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(recorder).toHaveCount(0);
});

test("the locations list shows the variables of the device", async ({ page }) => {
  const region = await openSettings(page);
  await openPage(region, "Locations");
  const list = region.getByRole("list", { name: "Location variables" });
  await expect(list.getByRole("listitem").first()).toBeVisible();
  // The row stays inside the page.
  const item = await region.locator(".hx-settings-item:has(.locations)").boundingBox();
  const inner = await region.locator(".locations").boundingBox();
  expect(inner!.x + inner!.width).toBeLessThanOrEqual(item!.x + item!.width + 1);
});

for (const width of [1280, 720]) {
  test(`the access token stays inside its row at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const region = await openSettings(page);
    await openPage(region, "Sync");
    await expect(region.locator(".hx-settings-page h2")).toHaveText([
      "GitHub",
      "Automatic sync",
      "Review",
    ]);
    const row = await region.locator(".hx-settings-item:has(.token)").boundingBox();
    for (const part of await region.locator(".token *").all()) {
      const box = await part.boundingBox();
      if (box) expect(box.x + box.width).toBeLessThanOrEqual(row!.x + row!.width + 1);
    }
  });
}
