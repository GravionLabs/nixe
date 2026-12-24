// The floating note bar on a phone (#1858): one row from 360 px wide, in English and German, in reading and
// editing mode, with every button 44 px in both directions; at 320 px it may wrap but nothing is cut off.
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openNote } from "./steps";

/** Opens a note on the desktop layout, then narrows the window to a phone. */
async function phoneNote(page: Page, width: number): Promise<void> {
  await page.goto("/");
  // The name of the tree follows the language.
  await page.getByRole("tree", { name: /^(Files|Dateien)$/ }).waitFor();
  await openNote(page, "Home.md");
  await page.setViewportSize({ width, height: 800 });
  await page.locator("app-mobile-shell").waitFor();
  await page.locator("app-note-bar").waitFor();
}

async function measure(page: Page) {
  return page.locator("app-note-bar").evaluate((bar) => {
    const box = (node: Element) => {
      const { left, right, top, bottom, width, height } = node.getBoundingClientRect();
      return { left, right, top, bottom, width, height };
    };
    return {
      bar: box(bar),
      buttons: [...bar.querySelectorAll(":scope > button, .hx-select-button-option")].map(box),
      viewport: window.innerWidth,
    };
  });
}

for (const [locale, language, modes] of [
  ["en-US", "English", "View mode"],
  ["de-DE", "German", "Ansichtsmodus"],
] as const) {
  test.describe(`the note bar in ${language}`, () => {
    test.use({ locale });

    for (const width of [360, 375, 390, 320]) {
      test(`${width} px: reading and editing mode`, async ({ page }) => {
        await phoneNote(page, width);
        const bar = page.locator("app-note-bar");
        const segments = bar.getByRole("group", { name: modes }).getByRole("button");
        // Reading comes first, then editing (live preview).
        for (const segment of [segments.nth(0), segments.nth(1)]) {
          await segment.click();
          await expect(segment).toHaveAttribute("aria-pressed", "true");
          await expect(bar.getByRole("button")).toHaveCount(8);

          const { bar: box, buttons, viewport } = await measure(page);
          expect(buttons).toHaveLength(8);
          // One row is 44 px plus padding and border; two rows are about 100 px.
          if (width >= 360) expect(box.height, "height of the bar").toBeLessThan(60);
          expect(box.left).toBeGreaterThanOrEqual(0);
          expect(box.right).toBeLessThanOrEqual(viewport);
          for (const button of buttons) {
            expect(button.width).toBeGreaterThanOrEqual(44);
            expect(button.height).toBeGreaterThanOrEqual(44);
            expect(button.left).toBeGreaterThanOrEqual(box.left);
            expect(button.right).toBeLessThanOrEqual(box.right);
            expect(button.bottom).toBeLessThanOrEqual(box.bottom);
          }
        }
      });
    }
  });
}
