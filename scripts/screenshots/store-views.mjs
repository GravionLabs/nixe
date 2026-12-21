// The views of the App Store screenshots (#1741): the app as an iPhone shows it, with the demo vault.
// `scripts/screenshots-store.mjs` takes each one on every device of `DEVICES`.

/** The user agent of an iPhone: `detectPlatform` gives `ios`, so the app is the iPhone app. */
export const IPHONE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";

/**
 * The sizes App Store Connect asks for (https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/):
 * the screen in CSS px, its scale and the bands of the status bar and the home indicator, which the
 * app leaves free on the device. The picture is `width × height` times `scale`.
 */
export const DEVICES = [
  { name: "iphone-6.9", width: 440, height: 956, scale: 3, top: 62, bottom: 34 },
  { name: "iphone-6.3", width: 402, height: 874, scale: 3, top: 62, bottom: 34 },
];

/** Waits for the editor of the note the app opened. */
async function ready(page) {
  await page.locator(".cm-content").waitFor();
}

/** Opens the drawer of the phone layout. */
async function openDrawer(page) {
  await page.getByRole("button", { name: "Menu" }).click();
  return page.locator("app-mobile-drawer");
}

/** Shows a section of the drawer ("Files", "Tasks", …). */
async function showSection(drawer, label) {
  await drawer.locator('[aria-label="Shown section"]').getByRole("button", { name: label }).click();
}

/** Opens the note `path` from the files of the drawer; the drawer closes. */
async function openNote(page, path) {
  const drawer = await openDrawer(page);
  await showSection(drawer, "Files");
  const parts = path.split("/");
  for (const folder of parts.slice(0, -1)) {
    await drawer.getByRole("treeitem", { name: folder, exact: true }).click();
  }
  // The name of a changed note ends with its Git mark ("Ideas.md M").
  const name = new RegExp(`^${parts.at(-1).replaceAll(".", "\\.")}( |$)`);
  await drawer.getByRole("treeitem", { name }).click();
  await drawer.waitFor({ state: "hidden" });
  await ready(page);
  // The cursor goes to the empty last line, so no line shows its Markdown marks ("# Ideas").
  await page.locator(".cm-content .cm-line").last().click();
  await page.evaluate(() => document.activeElement?.blur());
}

/** Switches the open note to the reading view. */
async function read(page) {
  await page
    .getByRole("group", { name: "View mode" })
    .getByRole("button", { name: "Reading" })
    .click();
  await page.locator("article.markdown-body").getByRole("heading").first().waitFor();
}

/** In upload order: App Store Connect shows the first three in the search results. */
export const STORE_VIEWS = [
  {
    // A note in live preview: a table, a callout, code.
    name: "01-note",
    theme: "light",
    run: async (page) => {
      await ready(page);
      await openNote(page, "Projects/Nixe.md");
    },
  },
  {
    // The links of the note and the notes that link to it (#1406).
    name: "02-links",
    theme: "light",
    run: async (page) => {
      await ready(page);
      await openNote(page, "Projects/Nixe.md");
      await page.locator("app-note-bar .note").click();
      const sheet = page.locator(".note-sheet");
      await sheet.getByRole("button", { name: "Links" }).click();
      await sheet.locator(".backlink-count").waitFor();
    },
  },
  {
    // The notes of the vault, with the sync below.
    name: "03-files",
    theme: "light",
    run: async (page) => {
      await ready(page);
      const drawer = await openDrawer(page);
      await showSection(drawer, "Files");
      for (const folder of ["Projects", "Links"]) {
        await drawer.getByRole("treeitem", { name: folder, exact: true }).click();
      }
      await drawer.getByRole("treeitem", { name: "Reading", exact: true }).waitFor();
    },
  },
  {
    // The open tasks of all notes.
    name: "04-tasks",
    theme: "light",
    run: async (page) => {
      await ready(page);
      const drawer = await openDrawer(page);
      await showSection(drawer, "Tasks");
      await drawer.getByRole("checkbox", { name: "A graph of the notes" }).waitFor();
    },
  },
  {
    // A saved web page in the reading view.
    name: "05-web-page",
    theme: "light",
    run: async (page) => {
      await ready(page);
      await openNote(page, "Links/Reading/Plain text lasts.md");
      await read(page);
    },
  },
  {
    // The dark theme: a note with tasks.
    name: "06-dark",
    theme: "dark",
    run: async (page) => {
      await ready(page);
      await openNote(page, "Ideas.md");
    },
  },
  {
    // The search of the drawer with a query: its header shows the title, and the icon buttons wrap to a row below it (#1748).
    name: "07-search",
    theme: "light",
    run: async (page) => {
      await ready(page);
      const drawer = await openDrawer(page);
      await showSection(drawer, "Search");
      await drawer.getByRole("searchbox", { name: "Search the vault" }).fill("plain text");
      await drawer.getByRole("button", { name: "Bookmark this search" }).waitFor();
    },
  },
];
