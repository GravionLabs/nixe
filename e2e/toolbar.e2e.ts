// The toolbar end and the properties toggle (#406, #418): layout by bounding boxes, the toggle by
// the button, the palette command and the settings page. The demo vault opens on `Home`, which has
// frontmatter (`src/demo/nixe/data.ts`).
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openPalette, ready } from "./steps";

const toggle = (page: Page): Locator =>
  page.getByRole("button", { name: "Toggle properties in document" });
const star = (page: Page): Locator =>
  page.getByRole("button", { name: "Bookmark the note (or remove it)" });
const more = (page: Page): Locator => page.getByRole("button", { name: "More actions" });
const folded = (page: Page): Locator => page.locator(".cm-content .properties-summary");

test.describe("layout of the toolbar end", () => {
  for (const width of [1800, 1280, 720]) {
    test(`nothing overlaps and the path is centred at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await ready(page);
      const modes = page.getByRole("group", { name: "View mode" });
      await expect(toggle(page)).toBeVisible();

      const items: Locator[] = [
        page.getByRole("button", { name: "Forward" }),
        page.getByRole("navigation", { name: "Path of the note" }),
        modes,
        toggle(page),
        page.locator("hx-app-toolbar").getByRole("button", { name: "New note" }),
        page.locator("hx-app-toolbar").getByRole("button", { name: "Open today's daily note" }),
        star(page),
        more(page),
      ];
      const boxes: { x: number; y: number; width: number; height: number }[] = [];
      for (const item of items) {
        await expect(item).toBeVisible();
        const box = await item.boundingBox();
        expect(box).not.toBeNull();
        boxes.push(box!);
      }
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i]!;
          const b = boxes[j]!;
          const apart =
            a.x + a.width <= b.x + 0.5 ||
            b.x + b.width <= a.x + 0.5 ||
            a.y + a.height <= b.y + 0.5 ||
            b.y + b.height <= a.y + 0.5;
          expect(apart, `element ${i} overlaps element ${j}: ${JSON.stringify([a, b])}`).toBe(true);
        }
      }

      // The path sits in the middle of the window.
      const path = await page.getByRole("navigation", { name: "Path of the note" }).boundingBox();
      expect(path).not.toBeNull();
      const middle = path!.x + path!.width / 2;
      expect(Math.abs(middle - width / 2), "path off centre").toBeLessThanOrEqual(2);

      // The view mode is a group of three icon buttons.
      await expect(modes.getByRole("button")).toHaveCount(3);
      await expect(modes.locator("select")).toHaveCount(0);
    });
  }
});

/** Adds buttons in Settings → Appearance → Toolbar until `count` are chosen, then goes back to `Home`. */
async function chooseButtons(page: Page, count: number): Promise<void> {
  await page.keyboard.press("ControlOrMeta+,");
  await page.getByRole("searchbox", { name: "Search settings" }).fill("Toolbar");
  await page
    .getByRole("tree", { name: "Settings" })
    .getByRole("treeitem", { name: "Appearance", exact: true })
    .click();
  const chosen = page.getByRole("list", { name: "Buttons of the toolbar" }).getByRole("listitem");
  const others = page.getByRole("list", { name: "Other commands" });
  while ((await chosen.count()) < count) {
    await others.getByRole("button", { name: /^Add/ }).first().click();
  }
  await page.getByRole("tab", { name: "Home" }).click();
}

/** The buttons of the toolbar that reach out of the window or over each other. */
async function misplaced(page: Page): Promise<string[]> {
  return page.locator("hx-app-toolbar").evaluate((bar) => {
    const boxes = [...bar.querySelectorAll("button")].map((button) => ({
      name: button.getAttribute("aria-label") ?? button.textContent?.trim() ?? "",
      box: button.getBoundingClientRect(),
    }));
    const end = bar.getBoundingClientRect().right + 0.5;
    return boxes.flatMap(({ name, box }, i) => [
      ...(box.left < -0.5 || box.right > end ? [`${name} is cut off`] : []),
      ...boxes
        .slice(i + 1)
        .filter((o) => box.left < o.box.right - 0.5 && o.box.left < box.right - 0.5)
        .map((o) => `${name} overlaps ${o.name}`),
    ]);
  });
}

test.describe("a narrow window (#1214)", () => {
  const commands = (page: Page): Locator => page.locator("hx-app-toolbar button.command");
  const names = (page: Page): Promise<(string | null)[]> =>
    commands(page).evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")));
  const resize = async (page: Page, width: number): Promise<void> => {
    await page.setViewportSize({ width, height: 800 });
  };

  for (const count of [4, 12]) {
    test(`no button is cut off or overlaps with ${count} chosen buttons`, async ({ page }) => {
      await resize(page, 1800);
      await ready(page);
      await chooseButtons(page, count);
      const all = await names(page);
      for (const width of [1280, 900, 720, 600]) {
        await resize(page, width);
        await expect.poll(() => misplaced(page), `at ${width} px`).toEqual([]);
        // The buttons that stay are the first of the list.
        const shown = await names(page);
        expect(shown).toEqual(all.slice(0, shown.length));
        await expect(more(page)).toBeVisible();
        await expect(toggle(page)).toBeVisible();
      }
      await resize(page, 1800);
      await expect(commands(page)).toHaveCount(all.length);
    });
  }

  test("measures again when the buttons grow in a bar of the same size", async ({ page }) => {
    await resize(page, 1800);
    await ready(page);
    await chooseButtons(page, 12);
    await resize(page, 720);
    await expect.poll(() => commands(page).count()).toBeGreaterThan(0);
    await expect.poll(() => misplaced(page)).toEqual([]);
    // Like the phone sizes, which can apply after the bar was measured at its new width.
    await page.addStyleTag({ content: "hx-app-toolbar button.hx-button { min-width: 44px; }" });
    await expect.poll(() => misplaced(page)).toEqual([]);
  });

  test("moves the buttons into the menu and keeps the note name", async ({ page }) => {
    await resize(page, 1800);
    await ready(page);
    await chooseButtons(page, 12);
    const all = await names(page);
    await resize(page, 600);
    await expect.poll(() => commands(page).count()).toBeLessThan(all.length);
    const left = all.slice(await commands(page).count());

    const note = page.locator("hx-app-toolbar .crumb.note");
    const room = await note.evaluate((button) => ({
      label: button.querySelector(".label")!.getBoundingClientRect().width,
      text: button.querySelector(".label")!.scrollWidth,
      twelve: button.querySelector(".probe")!.getBoundingClientRect().width,
    }));
    expect(room.label).toBeGreaterThanOrEqual(Math.min(room.text, room.twelve) - 0.5);

    await more(page).click();
    const items = page.getByRole("menu", { name: "More actions" }).getByRole("menuitem");
    for (const [i, name] of left.entries()) await expect(items.nth(i)).toContainText(name!);
  });
});

test.describe("note actions", () => {
  test.beforeEach(async ({ page }) => {
    await ready(page);
    await expect(page.locator(".cm-content")).toContainText("Welcome to the demo vault");
  });

  test("the star bookmarks the open note and removes it again", async ({ page }) => {
    await expect(star(page)).toHaveAttribute("aria-pressed", "false");
    await star(page).click();
    await expect(star(page)).toHaveAttribute("aria-pressed", "true");
    await star(page).click();
    await expect(star(page)).toHaveAttribute("aria-pressed", "false");
  });

  test("the menu works with the keyboard", async ({ page }) => {
    await more(page).focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu", { name: "More actions" });
    await expect(menu.getByRole("menuitem", { name: "New link" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitem", { name: "New base" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(more(page)).toBeFocused();
    // The menu leaves the DOM on the key, before Angular renders: an Enter in between opens and closes
    // it in one render, and it never shows again. The attribute follows that render.
    await expect(more(page)).toHaveAttribute("aria-expanded", "false");

    await page.keyboard.press("Enter");
    await expect(menu.getByRole("menuitem", { name: "New link" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "New link" })).toBeVisible();
  });
});

test.describe("right rail", () => {
  test("opens, switches and closes the panel", async ({ page }) => {
    await ready(page);
    const rail = page.locator(".panel-rail");
    const panel = page.getByRole("region", { name: "Note panel" });
    const outline = rail.getByRole("button", { name: "Outline" });
    const links = rail.getByRole("button", { name: "Links" });
    await expect(rail).toBeVisible();
    await expect(panel).toHaveCount(0);
    await expect(rail.locator(".hx-activity-bar-active")).toHaveCount(0);

    await links.click();
    await expect(panel.getByRole("region", { name: "Backlinks" })).toBeVisible();
    await expect(links).toHaveClass(/hx-activity-bar-active/);

    await outline.click();
    await expect(outline).toHaveClass(/hx-activity-bar-active/);
    await expect(panel.getByRole("region", { name: "Backlinks" })).toHaveCount(0);

    await outline.click();
    await expect(panel).toHaveCount(0);
    await expect(rail).toBeVisible();
    await expect(rail.locator(".hx-activity-bar-active")).toHaveCount(0);
  });
});

test.describe("properties toggle", () => {
  test.beforeEach(async ({ page }) => {
    await ready(page);
    await expect(page.locator(".cm-content")).toContainText("Welcome to the demo vault");
  });

  test("is off at the start: no block in the document, the panel shows them", async ({ page }) => {
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
    await expect(folded(page)).toHaveCount(0);
    await expect(page.locator(".cm-content .properties-panel")).toHaveCount(0);
    // The right rail (#959) shows with and without the panel: one button per view.
    await page.locator(".panel-rail").getByRole("button", { name: "Properties" }).click();
    const panel = page.getByRole("region", { name: "Note panel" }).getByRole("region", {
      name: "Properties",
    });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("textbox", { name: "Name of property title" })).toBeVisible();
  });

  test("the button shows the folded line and hides it again", async ({ page }) => {
    await toggle(page).click();
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
    await expect(folded(page)).toBeVisible();
    await toggle(page).click();
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
    await expect(folded(page)).toHaveCount(0);
  });

  test("the palette command toggle-properties does the same", async ({ page }) => {
    for (const pressed of ["true", "false"]) {
      await openPalette(page);
      await page.getByRole("combobox").fill(">Toggle properties");
      await page.getByRole("button", { name: /^Toggle properties\b/ }).click();
      await expect(toggle(page)).toHaveAttribute("aria-pressed", pressed);
      if (pressed === "true") await expect(folded(page)).toBeVisible();
      else await expect(folded(page)).toHaveCount(0);
    }
  });

  for (const width of [1800, 1280, 720]) {
    test(`the access token setting stays inside its column at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.keyboard.press("ControlOrMeta+,");
      await page.getByRole("searchbox", { name: "Search settings" }).fill("keychain");
      const token = page.locator(".token");
      // The demo build has no Git, so the setting may be absent there.
      if ((await token.count()) === 0) return;
      const column = await token.boundingBox();
      expect(column!.width).toBeLessThanOrEqual(320);
      // A long description wraps instead of squeezing the control (#457: 66 px at 720 px).
      expect(column!.width).toBeGreaterThanOrEqual(150);
      for (const child of await token.locator("*").all()) {
        const box = await child.boundingBox();
        if (!box) continue;
        expect(box.x + box.width).toBeLessThanOrEqual(column!.x + column!.width + 1);
      }
    });
  }

  test("the settings page offers the three states and the toggle follows", async ({ page }) => {
    await page.keyboard.press("ControlOrMeta+,");
    await page.getByRole("searchbox", { name: "Search settings" }).fill("Properties in document");
    // The search lists the matching pages (#730); the page itself opens from the tree.
    await page
      .getByRole("tree", { name: "Settings" })
      .getByRole("treeitem", { name: "Editor", exact: true, level: 2 })
      .click();
    const select = page.getByRole("combobox", { name: "Properties in document" });
    await select.click();
    await expect(page.locator(".hx-select-panel").getByRole("option")).toHaveText([
      "Visible",
      "Folded",
      "Hidden",
    ]);
    await page.keyboard.press("Escape");
    for (const [label, pressed] of [
      ["Folded", "true"],
      ["Hidden", "false"],
      ["Visible", "true"],
    ] as const) {
      await select.click();
      await page.locator(".hx-select-panel").getByRole("option", { name: label }).click();
      // The toggle is disabled while the settings tab is in front.
      await page.getByRole("tab", { name: "Home" }).click();
      await expect(toggle(page)).toHaveAttribute("aria-pressed", pressed);
      await page.getByRole("tab", { name: "Settings" }).click();
    }
  });
});
