// The demo base of the books among the screenshots (#402): `views.mjs` shoots its views.
import { openView, ready } from "./views.mjs";

/** The notes and the base of the pictures of the guide to bases (#1322). */
const BOOKS = {
  "Books.base": `filters: type == "book"
views:
  - type: table
    name: All books
    order: [file.name, author, status, rating]
  - type: cards
    name: Shelf
    image: note.cover
    imageAspectRatio: 0.6
    cardSize: 200
    order: [file.name, author, status]
`,
  ...Object.fromEntries(
    [
      ["Emma", "Jane Austen", "read", 5, "#7a5c99"],
      ["Frankenstein", "Mary Shelley", "reading", 4, "#3f7d58"],
      ["Middlemarch", "George Eliot", "wish", null, "#b5653a"],
      ["Moby-Dick", "Herman Melville", "wish", null, "#2f6690"],
      ["Walden", "Henry David Thoreau", "read", 3, "#8a8f3c"],
    ].map(([title, author, status, rating, cover]) => [
      `Books/${title}.md`,
      `---\ntype: book\nauthor: ${author}\nstatus: ${status}\n${rating ? `rating: ${rating}\n` : ""}cover: "${cover}"\n---\n\n# ${title}\n`,
    ]),
  ),
};

/** The board of the books, a base of its own so the other pictures keep their views. */
const BOARD = `filters: type == "book"
views:
  - type: kanban
    name: Board
    groupBy: { property: status, direction: ASC }
    groupOrder: [wish, reading, read]
    image: note.cover
    imageAspectRatio: 0.4
    columnWidth: 240
    order: [file.name, author]
`;

/** Starts the demo vault again with `notes` and opens the base `name` from the Bases view. */
async function openBase(page, notes, name) {
  await page.addInitScript((added) => (window.__demoNotes = added), notes);
  await page.reload();
  await ready(page);
  await openView(page, "bases");
  await page
    .getByRole("button", { name: new RegExp(`^${name}`) })
    .first()
    .click();
  await page.getByText("Jane Austen").first().waitFor();
}

/** Opens the base of the books. */
export const openBooks = (page) => openBase(page, BOOKS, "Books");

/** Opens the board of the books. */
export const openBoard = (page) => openBase(page, { ...BOOKS, "Board.base": BOARD }, "Board");
