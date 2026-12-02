// A click on a link to a heading of the same note (`[[#Heading|A]]`) opens that heading, also in a
// table and when the link leaves out the colon of the heading.
import { test, expect } from "./fixtures";
import { FAKE_VAULT } from "./fake-vault";
import { ready } from "./steps";

const filler = (n: number) => Array.from({ length: n }, (_, i) => `Filler line ${i}.\n`).join("\n");

const NOTE = [
  "---",
  "tags: [x]",
  "---",
  "",
  "# Plan",
  "",
  "| Tag | Einheit | Finisher |",
  "|---|---|---|",
  "| Mo | [[#Einheit A Core und Rücken\\|A]] | [[#Bauch 1 (Mo, Fr)\\|Bauch 1]] |",
  "",
  "Text [[#Bauch 1 (Mo, Fr)|Finisher]] in a paragraph.",
  "",
  filler(60),
  "## Einheit A: Core und Rücken",
  "",
  "Unit A.",
  "",
  filler(60),
  "### Bauch 1 (Mo, Fr)",
  "",
  "Finisher.",
  "",
].join("\n");

const script = { ...FAKE_VAULT, read_text_file: NOTE, list_vault_files: ["Home.md"] };

test.beforeEach(async ({ page }) => {
  await ready(page, { fake: true, script });
  await page.getByRole("treeitem", { name: "Home", exact: true }).click();
  await expect(page.locator(".cm-live-table a.wikilink").first()).toBeVisible();
});

test("a click on A in a table goes to its heading, which has a colon the link leaves out", async ({
  page,
}) => {
  await page.locator(".cm-live-table a.wikilink", { hasText: /^A$/ }).click();
  await expect(
    page.locator(".cm-line", { hasText: "Einheit A: Core und Rücken" }),
  ).toBeInViewport();
});

test("a click on a link with the exact heading in a table goes there", async ({ page }) => {
  await page.locator(".cm-live-table a.wikilink", { hasText: "Bauch 1" }).click();
  await expect(page.locator(".cm-line", { hasText: "Bauch 1 (Mo, Fr)" })).toBeInViewport();
});

test("a click on a heading link in a paragraph goes there", async ({ page }) => {
  // The paragraph is text of the editor, not a drawn anchor: click where its link text is.
  const at = await page.evaluate(() => {
    const line = [...document.querySelectorAll(".cm-line")].find((l) =>
      l.textContent?.includes("in a paragraph"),
    )!;
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const i = (node.textContent ?? "").indexOf("Finisher");
      if (i < 0) continue;
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + "Finisher".length);
      const r = range.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    return null;
  });
  expect(at).not.toBeNull();
  await page.mouse.click(at!.x, at!.y);
  await expect(page.locator(".cm-line", { hasText: "Bauch 1 (Mo, Fr)" })).toBeInViewport();
});
