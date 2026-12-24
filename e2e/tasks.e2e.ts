// A click on a task of the Tasks view shows its line in the editor, for a note that has to open and
// for one that is already open (#1218).
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { FAKE_VAULT } from "./fake-vault";
import { ready } from "./steps";

const filler = Array.from({ length: 80 }, (_, i) => `Filler line ${i}.\n`).join("\n");
const NOTE = `# Plan\n\n${filler}\n- [ ] Water the plants\n\n${filler}`;
const LINE = NOTE.split("\n").indexOf("- [ ] Water the plants") + 1;

const script = {
  ...FAKE_VAULT,
  read_text_file: NOTE,
  list_vault_files: ["Home.md"],
  tasks: [
    {
      path: "Home.md",
      title: "Home",
      line: LINE,
      text: "Water the plants",
      done: false,
      heading: "Plan",
      source: "- [ ] Water the plants",
    },
  ],
};

const line = (page: Page) => page.locator(".cm-line", { hasText: "Water the plants" });
const task = (page: Page) => page.getByRole("button", { name: /Water the plants/ });
/**
 * Waits until the line of the task has stayed at the top of the editor for 10 frames. The heights of
 * the lines are estimated until they are drawn, so the line can be at the top and move away again,
 * and `scrollToLine` repeats the scroll for up to 6 frames (#1866).
 */
const atRest = (page: Page) =>
  page.waitForFunction(() => {
    const top = (el: Element) => el.getBoundingClientRect().top;
    const scroller = document.querySelector(".cm-scroller")!;
    const found = [...scroller.querySelectorAll(".cm-line")].find((el) =>
      el.textContent?.includes("Water the plants"),
    );
    const w = window as unknown as { __framesAtTop?: number };
    w.__framesAtTop =
      found && Math.abs(top(found) - top(scroller)) < 40 ? (w.__framesAtTop ?? 0) + 1 : 0;
    return w.__framesAtTop >= 10;
  });

test.beforeEach(async ({ page }) => {
  await ready(page, { fake: true, script });
  await page.getByRole("button", { name: "Tasks", exact: true }).click();
});

test("a click on a task opens its note at the line", async ({ page }) => {
  await task(page).click();
  await expect(line(page)).toBeInViewport();
});

test("a click on a task of the open note goes back to its line", async ({ page }) => {
  await task(page).click();
  // In view is not done: a scroll of the test is scrolled back while the editor still settles.
  await atRest(page);
  await page.locator(".cm-scroller").evaluate((el) => (el.scrollTop = 0));
  await expect(line(page)).not.toBeInViewport();
  await task(page).click();
  await expect(line(page)).toBeInViewport();
});
