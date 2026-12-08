// The formatting toolbox at the bottom of the editor (#1211): it formats the selection, leaves the
// last line free and wraps in a narrow pane. The demo vault opens on `Home`.
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openPalette, ready } from "./steps";

const toolbox = (page: Page): Locator => page.getByRole("toolbar", { name: "Formatting" });
const content = (page: Page): Locator => page.locator(".cm-content");

/** Puts the cursor at the end of the note and types a new paragraph. */
async function typeAtEnd(page: Page, text: string): Promise<void> {
  await content(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type(text);
}

/** Waits until the line stands fully above the toolbox. */
async function expectAbove(page: Page, line: Locator): Promise<void> {
  await expect
    .poll(async () => {
      const text = await line.boundingBox();
      const bar = await toolbox(page).boundingBox();
      return text && bar ? text.y + text.height - bar.y : Number.NaN;
    })
    .toBeLessThanOrEqual(0);
}

async function split(page: Page): Promise<void> {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Split tab to the right" }).click();
  await expect(toolbox(page)).toHaveCount(2);
}

test.beforeEach(async ({ page }) => {
  await ready(page);
  await expect(content(page)).toContainText("Welcome to the demo vault");
});

test("bold formats the selection, keeps it and shows as pressed", async ({ page }) => {
  await typeAtEnd(page, "strong");
  await page.keyboard.press("Shift+Home");
  const bold = toolbox(page).getByRole("button", { name: "Bold" });
  await expect(bold).toHaveAttribute("aria-pressed", "false");
  await bold.click();
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  await expect(content(page)).toBeFocused();
  // The selection is still the word: typing replaces it.
  await page.keyboard.type("bolder");
  await expect(content(page).locator(".cm-line").last()).toContainText("bolder");
  await expect(content(page).locator(".cm-line").last()).not.toContainText("strong");
});

test("the heading menu sets the level of the line", async ({ page }) => {
  await typeAtEnd(page, "Title");
  const heading = toolbox(page).getByRole("button", { name: "Heading" });
  await heading.click();
  await page.getByRole("menuitem", { name: "Heading 2" }).click();
  await expect(heading).toHaveAttribute("aria-pressed", "true");
  await expect(content(page)).toBeFocused();
});

for (const width of [1280, 640]) {
  test(`the line being typed stays above the toolbox at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 500 });
    await typeAtEnd(page, "filler");
    for (let i = 0; i < 20; i++) await page.keyboard.press("Enter");
    await page.keyboard.type("the last line");
    await expectAbove(page, content(page).locator(".cm-line").last());
  });
}

test("the buttons wrap in a narrow pane and none is cut off", async ({ page }) => {
  // A split of a small window leaves each pane about 320 px.
  await page.setViewportSize({ width: 960, height: 700 });
  await typeAtEnd(page, "end");
  await split(page);
  const bars = toolbox(page);
  for (const bar of await bars.all()) {
    const outer = await bar.boundingBox();
    const rows = new Set<number>();
    for (const button of await bar.getByRole("button").all()) {
      const box = await button.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(outer!.x);
      expect(box!.x + box!.width).toBeLessThanOrEqual(outer!.x + outer!.width);
      rows.add(Math.round(box!.y));
    }
    expect(rows.size).toBeGreaterThan(1);
  }
});

test("in a split the toolbox acts on the note and selection of its own pane", async ({ page }) => {
  await typeAtEnd(page, "mine");
  await split(page);
  const left = content(page).first();
  const right = content(page).last();
  await left.locator(".cm-line").last().click();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Home");
  await right.locator(".cm-line").first().click();
  await toolbox(page).first().getByRole("button", { name: "Bold" }).click();
  await expect(left).toBeFocused();
  await expect(toolbox(page).first().getByRole("button", { name: "Bold" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("the reading view shows none", async ({ page }) => {
  await expect(toolbox(page)).toBeVisible();
  await page.getByRole("button", { name: "Reading", exact: true }).click();
  await expect(toolbox(page)).toHaveCount(0);
});

test("the command hides and shows it", async ({ page }) => {
  const run = async () => {
    await openPalette(page);
    await page.getByRole("combobox").fill(">Toggle formatting toolbox");
    await page.getByRole("button", { name: /^Toggle formatting toolbox/ }).click();
  };
  await run();
  await expect(toolbox(page)).toHaveCount(0);
  await run();
  await expect(toolbox(page)).toBeVisible();
});
