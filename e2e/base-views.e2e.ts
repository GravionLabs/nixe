// The views of a base in the running demo (#2144, #2145): the menu of a view changes its type, and a
// card of a board moves to another column (#2146).
import { test, expect } from "./fixtures";
import { ready, takeCalls } from "./steps";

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

test("shows a base as a board and chooses what it groups by", async ({ page }) => {
  await page.addInitScript((notes) => (window.__demoNotes = notes), BOOKS);
  await ready(page);
  await page.locator('hx-activity-bar:not(.panel-rail) [data-id="bases"]').click();
  await page.getByRole("list", { name: "Bases" }).getByRole("button", { name: "Books" }).click();
  await page.getByRole("button", { name: "View menu" }).click();
  await page.getByRole("menuitem", { name: "Show as kanban" }).click();

  await page.getByRole("button", { name: "Group by" }).click();
  await page.getByRole("option", { name: "author", exact: true }).click();

  const region = page.getByRole("region", { name: "Books.base" });
  await expect(region.getByRole("region", { name: "Jane Austen" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Group by: author" })).toBeVisible();
  await page.getByRole("main").getByRole("button", { name: "Edit base" }).click();
  await expect(page.locator(".cm-content")).toContainText("property: author");
  await expect(page.locator(".cm-content")).toContainText("direction: ASC");
});

test("shows a base as a board that scrolls inside the page", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 });
  const board = `filters: type == "book"
views:
  - type: kanban
    name: Board
    groupBy: { property: author }
    groupOrder: [Jane Austen, Henry David Thoreau, Mary Shelley, George Eliot]
    columnWidth: 300
`;
  // Enough books of one author to make their column higher than the window.
  const more = Array.from({ length: 12 }, (_, i) => [
    `Books/Novel ${i}.md`,
    `---\ntype: book\nauthor: Jane Austen\n---\n`,
  ]);
  await page.addInitScript((notes) => (window.__demoNotes = notes), {
    ...BOOKS,
    ...Object.fromEntries(more),
    "Books.base": board,
    "Shelf.md": `# Shelf\n\n![[Books.base]]\n`,
  });
  await ready(page);
  await page.locator('hx-activity-bar:not(.panel-rail) [data-id="bases"]').click();
  await page.getByRole("list", { name: "Bases" }).getByRole("button", { name: "Books" }).click();

  const region = page.getByRole("region", { name: "Books.base" });
  await expect(region.getByRole("region")).toHaveCount(4);
  const column = region.getByRole("region", { name: "Jane Austen" });
  await expect(column.getByRole("listitem")).toHaveCount(13);
  // The column scrolls on its own, not the board.
  const scrolls = (el: Element) => el.scrollHeight - el.clientHeight;
  expect(await column.getByRole("list").evaluate(scrolls)).toBeGreaterThan(0);
  expect(await region.evaluate(scrolls)).toBe(0);
  // The columns are wider than the pane: the board scrolls, the page does not.
  expect(await region.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0);

  // In a note the board is at most 70 % of the window high.
  await page.locator('hx-activity-bar:not(.panel-rail) [data-id="files"]').click();
  await page.getByRole("treeitem", { name: "Shelf" }).dblclick();
  const embedded = page.locator(".embedded .board-scroll");
  await expect(embedded).toBeVisible();
  expect((await embedded.boundingBox())!.height).toBeLessThanOrEqual(0.7 * 600 + 1);
  expect(await embedded.getByRole("list").first().evaluate(scrolls)).toBeGreaterThan(0);
});

test("moves a card by dragging, takes it back, and moves one from its menu by keyboard", async ({
  page,
}) => {
  const board = `filters: type == "book"
views:
  - type: kanban
    name: Board
    groupBy: { property: author }
    groupOrder: [Jane Austen, Henry David Thoreau, Mary Shelley]
    columnWidth: 200
`;
  const emma = BOOKS["Books/Emma.md"]!;
  await page.addInitScript((notes) => (window.__demoNotes = notes), {
    ...BOOKS,
    "Books.base": board,
  });
  await ready(page);
  await page.locator('hx-activity-bar:not(.panel-rail) [data-id="bases"]').click();
  await page.getByRole("list", { name: "Bases" }).getByRole("button", { name: "Books" }).click();
  const region = page.getByRole("region", { name: "Books.base" });
  const column = (name: string) => region.getByRole("region", { name });
  const written = async () =>
    (await takeCalls(page, "replace_text_file")).map((c) => c.args?.["content"]);
  const drag = async (to: { x: number; y: number }, end: () => Promise<void>) => {
    const from = (await region.getByRole("button", { name: "Emma", exact: true }).boundingBox())!;
    await page.mouse.move(from.x + 20, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await end();
  };
  const middle = async (name: string) => {
    const box = (await column(name).boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  await expect(column("Jane Austen").getByRole("listitem")).toHaveCount(1);
  await takeCalls(page);

  // Escape ends the drag: nothing is written, and the release opens no note.
  await drag(await middle("Mary Shelley"), async () => {
    await expect(column("Mary Shelley")).toHaveClass(/drop-target/);
    await page.keyboard.press("Escape");
    await page.mouse.up();
  });
  await expect(column("Jane Austen").getByRole("listitem")).toHaveCount(1);
  expect(await written()).toEqual([]);

  await drag(await middle("Mary Shelley"), () => page.mouse.up());
  await expect(column("Mary Shelley").getByRole("listitem")).toHaveText([/Emma/]);
  await expect.poll(written).toEqual([emma.replace("Jane Austen", "Mary Shelley")]);
  await expect(page.getByRole("tab", { name: "Emma" })).toHaveCount(0);

  await expect(page.getByText("Emma moved to Mary Shelley")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(column("Jane Austen").getByRole("listitem")).toHaveText([/Emma/]);
  await expect.poll(written).toEqual([emma]);

  // By keyboard alone: the menu key on the title, then the first entry; the focus follows the card.
  await region.getByRole("button", { name: "Emma", exact: true }).focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("group", { name: "Move to" }).getByRole("menuitem")).toHaveText([
    "Henry David Thoreau",
    "Mary Shelley",
  ]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  const moved = await expect
    .poll(written)
    .toHaveLength(1)
    .then(() => region.getByRole("button", { name: "Menu of Emma" }));
  await expect(moved).toBeFocused();
  await expect(column("Jane Austen").getByRole("listitem")).toHaveCount(0);
});
