// *Text size* (#1427) has to win the cascade against `:root.nixe-mobile` of a narrow window, which
// only a real browser can tell.
import { test, expect } from "./fixtures";
import { ready } from "./steps";

for (const [layout, width, standard] of [
  ["desktop", 1280, "14px"],
  ["mobile", 390, "17px"],
] as const) {
  test(`a chosen Text size sets the note text size in the ${layout} layout`, async ({ page }) => {
    await ready(page);
    const token = () =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--nixe-note-font-size").trim(),
      );
    await page.keyboard.press("ControlOrMeta+,");
    const region = page.getByRole("region", { name: "Settings" });
    await region
      .getByRole("tree", { name: "Settings" })
      .getByRole("treeitem", { name: "Appearance", exact: true })
      .click();
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(token).toBe(standard);
    const size = region.getByRole("spinbutton", { name: "Text size" });
    await size.fill("22");
    await size.press("Tab");
    await expect.poll(token).toBe("22px");
  });
}
