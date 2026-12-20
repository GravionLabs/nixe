// The header of the search in the phone drawer (#1748): its title and its icon buttons sit in one row, or the
// buttons wrap to their own row, but no box of the header overlaps another box or the section switcher.
import { test, expect } from "./fixtures";
import { ready } from "./steps";

for (const width of [402, 440]) {
  test(`the search header of the phone drawer does not overlap at ${width} px`, async ({
    page,
  }) => {
    await ready(page);
    // The file tree `ready` waits for is only there before the window narrows to a phone.
    await page.setViewportSize({ width, height: 874 });
    await page.locator("app-mobile-shell").waitFor();
    await page.getByRole("button", { name: "Menu" }).click();
    const drawer = page.locator("app-mobile-drawer");
    await drawer
      .locator('[aria-label="Shown section"]')
      .getByRole("button", { name: "Search" })
      .click();

    const header = drawer.locator("app-search header");
    await expect(header.locator(".actions button").first()).toBeVisible();

    const boxes = await header.evaluate((el) => {
      const rect = (node: Element) => {
        const r = node.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      };
      const title = [...el.children].filter((child) => !child.classList.contains("actions"));
      const parts = [...title, ...el.querySelectorAll(".actions button")].map(rect);
      const switcher = document
        .querySelector('app-mobile-drawer [aria-label="Shown section"]')!
        .getBoundingClientRect();
      return {
        header: rect(el),
        parts,
        switcherBottom: switcher.bottom,
      };
    });

    const overlap = (a: (typeof boxes.parts)[number], b: (typeof boxes.parts)[number]) =>
      a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    for (let i = 0; i < boxes.parts.length; i++) {
      for (let j = i + 1; j < boxes.parts.length; j++) {
        expect(overlap(boxes.parts[i], boxes.parts[j]), `parts ${i} and ${j}`).toBe(false);
      }
      expect(boxes.parts[i].top, `part ${i} below the switcher`).toBeGreaterThanOrEqual(
        boxes.switcherBottom - 0.5,
      );
      expect(boxes.parts[i].right, `part ${i} inside the header`).toBeLessThanOrEqual(
        boxes.header.right + 0.5,
      );
    }
  });
}
