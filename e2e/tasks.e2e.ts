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
  await expect(line(page)).toBeInViewport();
  await page.locator(".cm-scroller").evaluate((el) => (el.scrollTop = 0));
  await expect(line(page)).not.toBeInViewport();
  await task(page).click();
  await expect(line(page)).toBeInViewport();
});
