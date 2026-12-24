// *Find in note or PDF* while the note is edited (#1870): the search panel of the editor, with the focus
// in its field. On a phone it opens from the *…* menu of the note bar and fits 360 px.
import { test, expect } from "./fixtures";
import { openNote, openPalette, ready } from "./steps";

const MOD = process.platform === "darwin" ? "Meta" : "Control";

for (const mode of ["live preview", "source"] as const) {
  test(`phone, ${mode}: the note bar menu opens the search of the editor (#1870)`, async ({
    page,
  }) => {
    await ready(page);
    await openNote(page, "Home.md");
    await page.setViewportSize({ width: 360, height: 800 });
    const bar = page.locator("app-note-bar");
    const segments = bar.getByRole("group", { name: "View mode" }).getByRole("button");
    await segments.nth(mode === "source" ? 2 : 1).click();
    await page.locator(".cm-content").waitFor();

    await bar.locator(".more").click();
    await page.getByRole("menuitem", { name: /Find in note or PDF/ }).click();

    const panel = page.locator(".cm-search");
    await expect(panel.locator("input[name=search]")).toBeFocused();
    await page.keyboard.type("the");
    await expect(panel.locator(".cm-search-count")).toContainText("/");
    // Every control lies inside the window, and none under the close button.
    const layout = await panel.evaluate((node) => {
      const boxes = [...node.querySelectorAll("input[type=text], input:not([type]), button, label")]
        .map((el) => ({ name: el.getAttribute("name") ?? el.textContent, el }))
        .map(({ name, el }) => ({ name, box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0);
      const close = node.querySelector("[name=close]")!.getBoundingClientRect();
      return {
        overflow: node.scrollWidth - node.clientWidth,
        outside: boxes.filter(({ box }) => box.left < 0 || box.right > window.innerWidth).length,
        covered: boxes.filter(
          ({ name, box }) =>
            name !== "close" &&
            box.right > close.left &&
            box.left < close.right &&
            box.bottom > close.top &&
            box.top < close.bottom,
        ).length,
        top: node.getBoundingClientRect().top,
        fieldFont: Number.parseFloat(getComputedStyle(node.querySelector("input")!).fontSize),
        bottom: node.getBoundingClientRect().bottom,
      };
    });
    expect(layout.overflow).toBeLessThanOrEqual(0);
    expect(layout.outside).toBe(0);
    expect(layout.covered).toBe(0);
    expect(layout.top).toBeGreaterThanOrEqual(0);
    // iOS zooms the page into a smaller field, and the panel would not fit any more.
    expect(layout.fieldFont).toBeGreaterThanOrEqual(16);
    // Above the keyboard and the bars at the bottom.
    expect(layout.bottom).toBeLessThan(400);
  });
}

test("desktop: Mod+F opens one search in the editor (#1870)", async ({ page }) => {
  await ready(page);
  await openNote(page, "Home.md");
  await page.keyboard.press(`${MOD}+e`);
  const content = page.locator(".cm-content");
  await content.click();
  await page.keyboard.press(`${MOD}+f`);
  await expect(page.locator(".cm-search input[name=search]")).toBeFocused();
  await expect(page.locator(".cm-search")).toHaveCount(1);
  await expect(page.getByRole("search")).toHaveCount(0);
});

test("the command palette leaves the focus in the search of the editor (#1870)", async ({
  page,
}) => {
  await ready(page);
  await openNote(page, "Home.md");
  await page.keyboard.press(`${MOD}+e`);
  await page.locator(".cm-content").click();
  await openPalette(page);
  await page.getByRole("combobox").fill("> Find in note");
  await page.keyboard.press("Enter");
  await expect(page.locator(".cm-search input[name=search]")).toBeFocused();
});
