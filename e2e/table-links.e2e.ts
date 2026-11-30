// A click on a link drawn in a table of the live preview opens it (#726), also in a callout (#781).
import type { Page } from "@playwright/test";

import { test, expect } from "./fixtures";
import { FAKE_VAULT } from "./fake-vault";
import { ready } from "./steps";

const NOTE = [
  "# Home",
  "",
  "| Link | Note |",
  "| --- | --- |",
  "| [Site](https://example.org/page) | [[Other]] |",
  "| https://example.org/bare | text |",
  "| **[Bold](https://example.org/bold)** | x |",
  "",
  "> [!note]",
  "> | Callout | Note |",
  "> | --- | --- |",
  "> | [Inside](https://example.org/inside) | [[Third]] |",
  "",
  "end",
  "",
].join("\n");

const script = {
  ...FAKE_VAULT,
  read_text_file: NOTE,
  list_vault_files: ["Home.md", "Other.md", "Third.md"],
};

const opened = (page: Page) =>
  page.evaluate(() => (window as unknown as { __demoOpened?: string[] }).__demoOpened ?? []);

test.beforeEach(async ({ page }) => {
  await ready(page, { fake: true, script });
  await page.getByRole("treeitem", { name: "Home", exact: true }).click();
  await expect(page.locator(".cm-live-table a").first()).toBeVisible();
});

for (const [name, url] of [
  ["Site", "https://example.org/page"],
  ["https://example.org/bare", "https://example.org/bare"],
  ["Bold", "https://example.org/bold"],
]) {
  test(`a click on the link ${name} in a table cell opens it`, async ({ page }) => {
    await page.locator(".cm-live-table a", { hasText: name }).click();
    await expect.poll(() => opened(page)).toEqual([url]);
    await expect(page.locator(".cm-live-table a", { hasText: name })).toBeVisible();
  });
}

test("a click on a wikilink in a table cell opens the note", async ({ page }) => {
  await page.locator(".cm-live-table a.wikilink").click();
  await expect(page.getByRole("tab", { name: "Other", selected: true })).toBeVisible();
});

test("Ctrl or Cmd on a wikilink in a table cell opens the note in a new tab", async ({ page }) => {
  await page.locator(".cm-live-table a.wikilink").click({ modifiers: ["ControlOrMeta"] });
  await expect(page.getByRole("tab", { name: "Other", selected: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Home" })).toBeVisible();
});

test("a click beside the link edits the cell", async ({ page }) => {
  const cell = page.locator(".cm-live-table td", { hasText: "Site" });
  const box = (await cell.boundingBox())!;
  await cell.click({ position: { x: box.width - 3, y: box.height / 2 } });
  await expect(cell).toHaveText("[Site](https://example.org/page)");
  expect(await opened(page)).toEqual([]);
});

test("a click on a URL in a table inside a callout opens it", async ({ page }) => {
  const url = page.url();
  await page.locator(".cm-live-callout td a", { hasText: "Inside" }).click();
  await expect.poll(() => opened(page)).toEqual(["https://example.org/inside"]);
  expect(page.url()).toBe(url);
});

test("a click on a wikilink in a table inside a callout opens the note", async ({ page }) => {
  await page.locator(".cm-live-callout td a.wikilink").click();
  await expect(page.getByRole("tab", { name: "Third", selected: true })).toBeVisible();
});
