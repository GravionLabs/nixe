// *Limit reading width* (#1410) has to win the cascade against the sizes of `styles.scss`, also
// against `:root.nixe-mobile` of a narrow window, which only a real browser can tell.
import { test, expect } from "./fixtures";
import { ready } from "./steps";

for (const [layout, width, limit] of [
  ["desktop", 1280, "980px"],
  ["mobile", 390, "46rem"],
] as const) {
  test(`switching Limit reading width off removes the limit in the ${layout} layout`, async ({
    page,
  }) => {
    await ready(page);
    const token = () =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--nixe-content-width").trim(),
      );
    await page.keyboard.press("ControlOrMeta+,");
    const region = page.getByRole("region", { name: "Settings" });
    await region
      .getByRole("tree", { name: "Settings" })
      .getByRole("treeitem", { name: "Appearance", exact: true })
      .click();
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(token).toBe(limit);
    await region.getByRole("switch", { name: "Limit reading width" }).click();
    await expect.poll(token).toBe("none");
  });
}
