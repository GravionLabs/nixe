// A click on a link in the text of the live preview opens it.
import type { Page } from "@playwright/test";

import { test, expect } from "./fixtures";
import { FAKE_VAULT } from "./fake-vault";
import { ready } from "./steps";

const NOTE = [
  "# Home with [Head](https://example.org/head)",
  "",
  "Text [Site](https://example.org/page) and https://example.org/bare and [[Other]] end.",
  "",
  "- item [Item](https://example.org/item)",
  "- [ ] task [Task](https://example.org/task)",
  "",
  "**[Bold](https://example.org/bold)** and *[Em](https://example.org/em)*",
  "",
  "> quote [Quote](https://example.org/quote)",
  "",
  "> [!note]",
  "> callout [Call](https://example.org/call)",
  "",
  "last line",
  "",
].join("\n");

const script = {
  ...FAKE_VAULT,
  read_text_file: NOTE,
  list_vault_files: ["Home.md", "Other.md"],
};

const opened = (page: Page) =>
  page.evaluate(() => (window as unknown as { __demoOpened?: string[] }).__demoOpened ?? []);

/** A real click on the middle of the first occurrence of `text` in the text of the editor. */
async function clickText(page: Page, text: string): Promise<void> {
  const at = await page.evaluate((needle) => {
    const walker = document.createTreeWalker(
      document.querySelector(".cm-content")!,
      NodeFilter.SHOW_TEXT,
    );
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const i = (node.textContent ?? "").indexOf(needle);
      if (i < 0) continue;
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + needle.length);
      const r = range.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    return null;
  }, text);
  expect(at, `"${text}" is drawn`).not.toBeNull();
  await page.mouse.click(at!.x, at!.y);
}

test.beforeEach(async ({ page }) => {
  await ready(page, { fake: true, script });
  await page.getByRole("treeitem", { name: "Home", exact: true }).click();
  await expect(page.locator(".cm-content")).toContainText("last line");
  // the cursor sits in the last line, away from the links
  await page.locator(".cm-line", { hasText: "last line" }).click();
});

for (const [name, url] of [
  ["Head", "https://example.org/head"],
  ["Site", "https://example.org/page"],
  ["https://example.org/bare", "https://example.org/bare"],
  ["Item", "https://example.org/item"],
  ["Task", "https://example.org/task"],
  ["Bold", "https://example.org/bold"],
  ["Em", "https://example.org/em"],
  ["Quote", "https://example.org/quote"],
  ["Call", "https://example.org/call"],
]) {
  test(`a plain click on ${name} opens it`, async ({ page }) => {
    await clickText(page, name);
    await expect.poll(() => opened(page)).toEqual([url]);
  });
}

test("a plain click on a wikilink opens the note", async ({ page }) => {
  await page
    .locator(".cm-line .cm-wikilink, .cm-line a.wikilink", { hasText: "Other" })
    .first()
    .click();
  await expect(page.getByRole("tab", { name: "Other", selected: true })).toBeVisible();
});
