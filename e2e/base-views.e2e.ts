// The views of a base in the running demo (#2144): the menu of a view changes its type.
import { test, expect } from "./fixtures";
import { ready } from "./steps";

const BOOKS: Record<string, string> = {
  "Books.base": `filters: type == "book"
views:
  - type: table
    name: All books
    order: [file.name, author]
`,
  "Books/Emma.md": `---\ntype: book\nauthor: Jane Austen\n---\n\n# Emma\n`,
  "Books/Walden.md": `---\ntype: book\nauthor: Henry David Thoreau\n---\n\n# Walden\n`,
};

test("switches a base to a list and opens a note from it", async ({ page }) => {
  await page.addInitScript((notes) => (window.__demoNotes = notes), BOOKS);
  await ready(page);
  await page.locator('hx-activity-bar:not(.panel-rail) [data-id="bases"]').click();
  await page.getByRole("list", { name: "Bases" }).getByRole("button", { name: "Books" }).click();
  await expect(page.getByRole("table", { name: "Books.base" })).toBeVisible();

  await page.getByRole("button", { name: "View menu" }).click();
  await page.getByRole("menuitem", { name: "Show as list" }).click();

  const list = page.getByRole("region", { name: "Books.base" });
  await expect(list.getByRole("listitem")).toHaveText([/Emma\s*,\s*Jane Austen/, /Walden/]);
  await list.getByRole("button", { name: "Emma", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Emma", selected: true })).toBeVisible();
});
