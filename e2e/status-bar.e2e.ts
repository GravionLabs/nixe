// A status bar that is too full for its window shortens its items; it never draws one over another
// (#1909). Only a real browser lays the two groups out.
import { test, expect } from "./fixtures";
import { openNote, ready } from "./steps";

// 600 px is the smallest window (`minWidth` in `src-tauri/tauri.conf.json`).
for (const width of [700, 600]) {
  test(`the status bar items do not overlap at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await ready(page);
    await openNote(page, "Home.md");
    const bar = page.locator("app-status-bar");
    await expect(bar.getByText("1 suggestion to review")).toBeVisible();
    await expect(bar.getByText("1 backlink")).toBeVisible();
    await expect(bar.locator(".words")).toBeVisible();

    await expect
      .poll(() =>
        bar.evaluate((host) => {
          // What is drawn, left to right: a control that sticks out of its item counts too.
          const boxes = [...host.querySelectorAll(".hx-status-control")]
            .map((element) => ({
              text: (element.textContent ?? "").trim(),
              box: element.getBoundingClientRect(),
            }))
            .filter(({ box }) => box.width > 0)
            .sort((a, b) => a.box.left - b.box.left);
          return boxes.flatMap(({ text, box }, i) => {
            const next = boxes[i + 1];
            if (next && next.box.left < box.right - 0.5) return [`${text} | ${next.text}`];
            return box.right > window.innerWidth ? [`${text} | window edge`] : [];
          });
        }),
      )
      .toEqual([]);
  });
}
