// The views of the screenshots (#402): what the app does before each picture. `scripts/screenshots.mjs`
// runs them in light and dark against the demo backend (`src/demo/nixe/`); the e2e tests (#401) use
// the step helpers too. A step uses what a user sees (a button name, a text), so a renamed label
// fails the run instead of shooting the wrong screen.

/** The instant the clock is fixed to; the demo vault counts from it (`src/demo/nixe/data.ts`). */
export const TIME = "2026-11-21T09:00:00Z";
/** The window of every picture. */
export const VIEWPORT = { width: 1280, height: 800 };
/** The window of the phone pictures: an iPhone 15, narrow enough for the phone layout. */
export const PHONE_VIEWPORT = { width: 393, height: 852 };

/** Opens the note Nixe for a phone picture. */
async function openPhoneNote(page) {
  await ready(page);
  await openFolder(page, "Projects");
  await openNote(page, "Nixe");
  await page.locator(".cm-content").waitFor();
}

/** Narrows the window to a phone: the file tree and the view modes are only there before. */
async function narrowToPhone(page) {
  await page.setViewportSize(PHONE_VIEWPORT);
  await page.locator("html.nixe-mobile app-note-bar").waitFor();
}

/** Waits for the app to show the file tree of the demo vault. */
export async function ready(page) {
  await page.getByRole("treeitem").first().waitFor();
}

/** Opens the note `name` from the file tree (a double click pins the tab). */
export async function openNote(page, name) {
  await page.getByRole("treeitem", { name }).first().dblclick();
}

/** Unfolds the folder `name` of the file tree. */
export async function openFolder(page, name) {
  await page.getByRole("treeitem", { name }).first().click();
}

/** Opens a view of the activity bar by its id ("files", "search", …). */
export async function openView(page, id) {
  await page.locator(`hx-activity-bar:not(.panel-rail) [data-id="${id}"]`).click();
}

/** Types `query` into the vault search and waits for the first result. */
export async function searchFor(page, query) {
  await openView(page, "search");
  await page.getByLabel("Search the vault").fill(query);
  await page.getByRole("group", { name: "Results" }).waitFor();
}

/** Selects `text` in the reading view (one text node holds it); the middle of the selection. */
export async function selectText(page, text) {
  return page.evaluate((wanted) => {
    const root = document.querySelector("article.markdown-body");
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const at = n.data.indexOf(wanted);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(n, at);
      range.setEnd(n, at + wanted.length);
      const selection = document.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
    throw new Error(`text not found: ${wanted}`);
  }, text);
}

/** Shows the backlinks panel of the open note. */
export async function showBacklinks(page) {
  await page.locator(".panel-rail").getByRole("button", { name: "Links" }).click();
  await page.getByRole("region", { name: "Backlinks" }).waitFor();
}

/** Opens the trust dialog of the demo script `summarize` on the note Nixe. */
export async function startScript(page) {
  await ready(page);
  await openFolder(page, "Projects");
  await openNote(page, "Nixe");
  await page.locator(".cm-content").waitFor();
  await page.keyboard.press("ControlOrMeta+P");
  await page.getByRole("combobox").fill(">Script: summarize");
  await page.getByRole("option", { name: /Script: summarize/ }).click();
  await page.getByRole("dialog", { name: /Trust the script summarize/ }).waitFor();
}

/** Trusts the demo folder trigger and opens the list of the files it offers. */
export async function showOfferedFiles(page) {
  await ready(page);
  await page.keyboard.press("ControlOrMeta+P");
  await page.getByRole("combobox").fill(">Script: triage-inbox");
  await page.getByRole("option", { name: /Script: triage-inbox/ }).click();
  await page.getByRole("button", { name: "Trust and run" }).click();
  await page.getByRole("button", { name: "Show files" }).click();
  await page.getByRole("dialog", { name: "Files for folder triggers" }).waitFor();
  await page.getByRole("checkbox", { name: "Inbox/Meeting notes.md" }).check();
}

/** Opens the settings tab (helix's `hx-settings-view`, #730). */
export async function openSettings(page) {
  await ready(page);
  await page.keyboard.press("ControlOrMeta+,");
  await page.getByRole("region", { name: "Settings" }).waitFor();
}

/** Opens a page of the settings tree by its title. */
export async function openSettingsPage(page, title) {
  await page
    .getByRole("tree", { name: "Settings" })
    .getByRole("treeitem", { name: title, exact: true })
    .click();
}

/** Opens the Graph tab of the demo vault and waits for its canvas. */
export async function openGraph(page) {
  await ready(page);
  await page.getByRole("button", { name: "Graph", exact: true }).click();
  await page.getByRole("img", { name: "Graph of the notes and their links" }).waitFor();
}

/** Runs the command `title` of the palette. */
export async function runCommand(page, title) {
  await page.keyboard.press("ControlOrMeta+P");
  await page.getByRole("combobox").fill(`>${title}`);
  await page.getByRole("option", { name: title }).first().click();
}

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

/** Opens the base of the books; the demo vault starts again with it. */
export async function openBooks(page) {
  await page.addInitScript((notes) => (window.__demoNotes = notes), BOOKS);
  await page.reload();
  await ready(page);
  await openView(page, "bases");
  await page
    .getByRole("button", { name: /^Books/ })
    .first()
    .click();
  await page.getByText("Jane Austen").first().waitFor();
}

/** Opens the terminal panel: the question to enable it is answered with yes. */
export async function openTerminal(page) {
  await page.evaluate(() => (window.__demoDialog = { ask: true }));
  await runCommand(page, "Toggle terminal");
  await page.getByRole("tablist", { name: "Terminals" }).getByRole("tab").first().waitFor();
  await page.locator(".xterm-helper-textarea").first().focus();
  // The canvas says nothing about its text: wait for the prompt.
  await page.waitForTimeout(500);
}

/** Opens the Git view and waits for its changes. */
export async function openGit(page) {
  await ready(page);
  await openView(page, "git");
  await page.getByLabel("Unsaved changes", { exact: true }).waitFor();
}

/** Each view: `name` (the file is `<name>-<theme>.png`) and `run(page)`. */
export const VIEWS = [
  {
    // The start page: the vault is open and no note is (#971).
    name: "start",
    run: async (page) => {
      await ready(page);
      await page.keyboard.press("ControlOrMeta+P");
      await page.getByRole("combobox").fill(">Close tab");
      await page.getByRole("option", { name: /Close tab/ }).click();
      await page.getByRole("heading", { name: "Nixe", level: 1 }).waitFor();
    },
  },
  {
    name: "editor",
    run: async (page) => {
      await ready(page);
      await openFolder(page, "Projects");
      await openNote(page, "Nixe");
      await page.locator(".cm-content").waitFor();
    },
  },
  {
    name: "backlinks",
    run: async (page) => {
      await ready(page);
      await openFolder(page, "Projects");
      await openNote(page, "Helix");
      await page.locator(".cm-content").waitFor();
      await showBacklinks(page);
      await page.getByRole("button", { name: /Home/ }).first().waitFor();
    },
  },
  {
    name: "settings-appearance",
    run: async (page) => {
      await openSettings(page);
      // helix's Appearance page with the two sections of nixe (#730).
      await page.getByRole("heading", { name: "Themes and snippets" }).waitFor();
    },
  },
  {
    // The Toolbar section of Appearance: the buttons of the toolbar and the other commands (#1213).
    name: "settings-toolbar",
    run: async (page) => {
      await openSettings(page);
      const heading = page.getByRole("heading", { name: "Toolbar", exact: true });
      await heading.waitFor();
      await heading.scrollIntoViewIfNeeded();
      await page.getByRole("list", { name: "Buttons of the toolbar" }).waitFor();
    },
  },
  {
    name: "settings-locations",
    run: async (page) => {
      await openSettings(page);
      await openSettingsPage(page, "Locations");
      await page.getByRole("list", { name: "Location variables" }).waitFor();
    },
  },
  {
    name: "epub-reader",
    run: async (page) => {
      await ready(page);
      // The dev hook of the demo build opens the book until a link does (#488).
      await page.evaluate(() => window.__nixeDev.openEpub("/demo/Notes/Books/sample.epub"));
      await page.getByRole("navigation", { name: "Table of contents" }).waitFor();
      await page.waitForFunction(() => document.querySelector("foliate-view") !== null);
      // The book follows the theme: wait until its frame is styled before the picture is taken.
      await page.waitForFunction(() =>
        [...document.querySelectorAll("foliate-view")].some(
          (v) =>
            v.renderer?.getContents?.()[0]?.doc &&
            getComputedStyle(v.renderer.getContents()[0].doc.documentElement).colorScheme !==
              "normal",
        ),
      );
    },
  },
  {
    name: "epub-highlight-menu",
    run: async (page) => {
      await ready(page);
      await page.evaluate(() => window.__nixeDev.openEpub("/demo/Notes/Books/sample.epub"));
      await page.getByRole("navigation", { name: "Table of contents" }).waitFor();
      // The right click on a selected word offers the highlight entries.
      let handle;
      await page.waitForFunction(() => document.querySelector("foliate-view"));
      for (let i = 0; i < 50 && !handle; i++) {
        handle = page.frames().find((f) => f.url().startsWith("blob:"));
        if (!handle) await page.waitForTimeout(100);
      }
      await handle.locator("h1").dblclick({ position: { x: 20, y: 10 } });
      await handle.locator("h1").click({ button: "right", position: { x: 20, y: 10 } });
      await page.getByRole("menuitem", { name: "Highlight with comment" }).waitFor();
    },
  },
  {
    name: "link-highlight-menu",
    run: async (page) => {
      await ready(page);
      await openFolder(page, "Links");
      await openFolder(page, "Reading");
      await openNote(page, "Plain text lasts");
      await page.locator(".cm-content").waitFor();
      // The reader text of a link note is highlighted in the reading view (#827).
      await page
        .getByRole("group", { name: "View mode" })
        .getByRole("button", { name: "Reading" })
        .click();
      const article = page.locator("article.markdown-body");
      await article.getByRole("heading", { name: "Plain text lasts" }).waitFor();
      await selectText(page, "outlives the app that wrote it");
      await page.keyboard.press("ControlOrMeta+Shift+KeyH");
      await article.locator("mark.nixe-highlight").first().waitFor();
      // The right click on a selected passage offers the highlight entries.
      const at = await selectText(page, "the words stay yours");
      await page.mouse.click(at.x, at.y, { button: "right" });
      await page.getByRole("menuitem", { name: "Highlight with comment" }).waitFor();
    },
  },
  {
    name: "pdf-reader",
    run: async (page) => {
      await ready(page);
      await page.evaluate(() => window.__nixeDev.openPdf("/demo/Notes/assets/doc.pdf"));
      // The first page is drawn and has its text layer.
      await page.locator('app-pdf .page[data-page-number="1"][data-loaded="true"]').waitFor();
      await page.locator("app-pdf .textLayer").first().waitFor();
      // A highlighted passage (#829).
      await selectInPdf(page, "sample PDF");
      await page.keyboard.press("ControlOrMeta+Shift+H");
      await page.locator("app-pdf .nixe-highlights > div").first().waitFor();
    },
  },
  {
    name: "pdf-highlight-menu",
    run: async (page) => {
      await ready(page);
      await page.evaluate(() => window.__nixeDev.openPdf("/demo/Notes/assets/doc.pdf"));
      await page.locator('app-pdf .page[data-page-number="1"][data-loaded="true"]').waitFor();
      await page.locator("app-pdf .textLayer").first().waitFor();
      // The right click on a selected passage offers the highlight entries.
      const at = await selectInPdf(page, "first page");
      await page.mouse.click(at.x, at.y, { button: "right" });
      await page.getByRole("menuitem", { name: "Highlight with comment" }).waitFor();
    },
  },
  {
    name: "clone",
    run: async (page) => {
      await ready(page);
      await page.keyboard.press("ControlOrMeta+P");
      await page.getByRole("combobox").fill(">Clone vault");
      await page.getByRole("option", { name: /Clone vault/ }).click();
      await page.getByRole("dialog", { name: "Clone vault" }).waitFor();
    },
  },
  {
    name: "scripts",
    run: async (page) => {
      await ready(page);
      await openView(page, "scripts");
      await page.getByRole("button", { name: "Edit triage-inbox" }).click();
      await page.locator(".cm-content").waitFor();
      await page.keyboard.press("ControlOrMeta+P");
      await page.getByRole("combobox").fill(">Show properties panel");
      await page.getByRole("option", { name: /Show properties panel/ }).click();
      await page.getByRole("textbox", { name: "Output path" }).waitFor();
    },
  },
  {
    name: "skills",
    run: async (page) => {
      await ready(page);
      await openView(page, "skills");
      await page.getByRole("list", { name: "Skills" }).waitFor();
    },
  },
  {
    name: "tasks",
    run: async (page) => {
      await ready(page);
      await openView(page, "tasks");
      await page.getByRole("button", { name: /A graph of the notes/ }).click();
      await page.locator(".cm-content").waitFor();
    },
  },
  {
    name: "script-trust",
    run: startScript,
  },
  {
    name: "script-result",
    run: async (page) => {
      await startScript(page);
      await page.getByRole("switch", { name: /git log/ }).check();
      await page.getByRole("button", { name: "Trust and run" }).click();
      await page.getByRole("region", { name: "Script result" }).getByText("Open tasks").waitFor();
    },
  },
  {
    name: "script-offered",
    run: showOfferedFiles,
  },
  {
    name: "links-dashboard",
    run: async (page) => {
      await ready(page);
      await openView(page, "links");
      await page.getByRole("group", { name: "Recent Links" }).waitFor();
    },
  },
  {
    name: "links-collection-menu",
    run: async (page) => {
      await ready(page);
      await openView(page, "links");
      await page.getByRole("group", { name: "Recent Links" }).waitFor();
      await page.locator('button.collection[title="Recipes"]').click({ button: "right" });
      await page.getByRole("menuitem", { name: "Color" }).click();
      await page.getByRole("menuitem", { name: "Teal" }).waitFor();
    },
  },
  {
    name: "links-selected-collection",
    run: async (page) => {
      await ready(page);
      await openView(page, "links");
      await page.getByRole("group", { name: "Recent Links" }).waitFor();
      await page.locator('button.collection[title="Recipes"]').click();
      await page.locator('button.collection[title="Recipes"][aria-current="page"]').waitFor();
      // Helix's hover fill would cover the selected fill while the pointer stays on the row.
      await page.mouse.move(VIEWPORT.width - 4, VIEWPORT.height - 4);
    },
  },
  {
    // The Graph tab with the notes of the demo vault in 2D (#1232).
    name: "graph",
    run: async (page) => {
      await ready(page);
      await page.getByRole("button", { name: "Graph", exact: true }).click();
      await page.getByRole("img", { name: "Graph of the notes and their links" }).waitFor();
      // The canvas says nothing about the layout; that of the few demo notes rests well within this.
      await page.waitForTimeout(2000);
    },
  },
  {
    // "New vault…" with a folder and a profile chosen: the dialog lists what it will create (#1321).
    name: "new-vault",
    run: async (page) => {
      // Taller than the other pictures, so that the list at the end of the dialog shows.
      await page.setViewportSize({ width: VIEWPORT.width, height: 1150 });
      await ready(page);
      await page.evaluate(() => (window.__demoDialog = { open: "/home/ada/Notes" }));
      await runCommand(page, "New vault…");
      const dialog = page.getByRole("dialog", { name: "New vault" });
      await dialog.getByRole("button", { name: "Choose folder…" }).click();
      await dialog.getByRole("checkbox", { name: "PARA" }).check();
      await dialog.getByText("Will be created").waitFor();
    },
  },
  {
    name: "base-table",
    run: openBooks,
  },
  {
    name: "base-cards",
    run: async (page) => {
      await openBooks(page);
      await page.getByText("Shelf", { exact: true }).click();
      await page.locator(".cards-scroll").waitFor();
    },
  },
  {
    name: "git",
    run: openGit,
  },
  {
    name: "git-compare",
    run: async (page) => {
      await openGit(page);
      await page.getByLabel("Unsaved changes", { exact: true }).getByTitle("Ideas.md").click();
      await page.getByLabel("Changed lines").waitFor();
    },
  },
  {
    name: "git-review",
    run: async (page) => {
      await openGit(page);
      await page.getByLabel("Suggestions waiting for review").getByRole("button").click();
      await page.getByRole("button", { name: "Finish review" }).waitFor();
    },
  },
  {
    name: "history",
    run: async (page) => {
      await ready(page);
      await openFolder(page, "Projects");
      await openNote(page, "Nixe");
      await openView(page, "history");
      await page.getByLabel("Versions", { exact: true }).first().waitFor();
    },
  },
  {
    name: "settings-sync",
    run: async (page) => {
      await openSettings(page);
      await openSettingsPage(page, "Sync");
      await page.getByRole("heading", { name: "Review", exact: true }).scrollIntoViewIfNeeded();
    },
  },
  {
    // The terminal below the note, with a command of Nixe in it (#1324).
    name: "terminal",
    run: async (page) => {
      await ready(page);
      await openNote(page, "Ideas");
      await openTerminal(page);
      await page.keyboard.type("ls\rnixe tasks\r");
    },
  },
  {
    name: "skill-tab",
    run: async (page) => {
      await ready(page);
      await openView(page, "skills");
      await page.getByRole("list", { name: "Skills" }).getByText("/vault", { exact: true }).click();
      await page.getByRole("button", { name: "Copy call" }).waitFor();
    },
  },
  {
    name: "skill-run",
    run: async (page) => {
      await ready(page);
      await runCommand(page, "Run skill…");
      await page.getByRole("option", { name: "/vault" }).first().click();
      await page.getByRole("dialog").getByLabel("Arguments").fill("update");
    },
  },
  {
    name: "new-vault-school",
    run: async (page) => {
      await page.setViewportSize({ width: VIEWPORT.width, height: 1050 });
      await ready(page);
      await page.evaluate(() => (window.__demoDialog = { open: "/home/ada/Notes" }));
      await runCommand(page, "New vault…");
      const dialog = page.getByRole("dialog", { name: "New vault" });
      await dialog.getByRole("button", { name: "Choose folder…" }).click();
      await dialog.getByRole("checkbox", { name: "School" }).check();
      await dialog.getByText("Will be created").waitFor();
    },
  },
  {
    name: "new-vault-teacher",
    run: async (page) => {
      await page.setViewportSize({ width: VIEWPORT.width, height: 1050 });
      await ready(page);
      await page.evaluate(() => (window.__demoDialog = { open: "/home/ada/Notes" }));
      await runCommand(page, "New vault…");
      const dialog = page.getByRole("dialog", { name: "New vault" });
      await dialog.getByRole("button", { name: "Choose folder…" }).click();
      await dialog.getByRole("checkbox", { name: "Teacher" }).check();
      await dialog.getByText("Will be created").waitFor();
    },
  },
  {
    name: "graph-filters",
    run: async (page) => {
      await ready(page);
      await page.getByRole("button", { name: "Graph", exact: true }).click();
      await page.getByRole("img", { name: "Graph of the notes and their links" }).waitFor();
      await page
        .getByRole("button", { name: /Filters/ })
        .first()
        .click();
      await page.getByLabel("Filters of the graph").waitFor();
      await page.waitForTimeout(2000);
    },
  },
  {
    name: "mind-map",
    run: async (page) => {
      await ready(page);
      await openFolder(page, "Projects");
      await openNote(page, "Nixe");
      await page.locator(".cm-content").waitFor();
      await runCommand(page, "Create mind map of this note");
      await page.getByLabel("Mind map", { exact: true }).waitFor();
      await page.waitForTimeout(500);
    },
  },
  {
    // The local graph of the note Nixe at depth 2, with the ring on the open note (#1356).
    name: "graph-local",
    run: async (page) => {
      await ready(page);
      await openFolder(page, "Projects");
      await openNote(page, "Nixe");
      await page.locator(".cm-content").waitFor();
      await openGraph(page);
      await page.getByRole("switch", { name: "Local graph" }).check();
      await page.getByRole("combobox", { name: "Depth of the local graph" }).click();
      await page.getByRole("option", { name: "Depth 2" }).click();
      await page.waitForTimeout(2000);
    },
  },
  {
    // The graph in 3D, lit (#1356).
    name: "graph-3d",
    run: async (page) => {
      await openGraph(page);
      await page.getByRole("button", { name: "3D", exact: true }).click();
      await page.waitForTimeout(2500);
    },
  },
  {
    // The pointer on the note Nixe: its glow, its neighbors and the preview (#1356).
    name: "graph-hover",
    run: async (page) => {
      await openGraph(page);
      await page.waitForTimeout(2000);
      // A name hangs just below its dot.
      const name = await page.locator(".name", { hasText: /^Nixe$/ }).boundingBox();
      if (!name) throw new Error("the name Nixe is not in the graph");
      // The preview opens on pointing only with Ctrl/Cmd held, unless the setting says always.
      await page.keyboard.down("Control");
      await page.mouse.move(name.x + name.width / 2, name.y - 8);
      await page.mouse.move(name.x + name.width / 2, name.y - 6);
      await page.locator(".glow").waitFor();
      await page.locator(".link-preview .markdown-body *").first().waitFor();
      await page.waitForTimeout(500);
    },
  },
  {
    // Today's daily note, opened from the activity bar (#1357).
    name: "daily-note",
    run: async (page) => {
      await ready(page);
      await openView(page, "daily-note");
      await page.locator(".cm-content").waitFor();
      await page.waitForTimeout(300);
    },
  },
  {
    name: "settings-shortcuts",
    run: async (page) => {
      await openSettings(page);
      await openSettingsPage(page, "Shortcuts");
      await page.getByText("Command palette").first().waitFor();
    },
  },
  {
    name: "settings-export",
    run: async (page) => {
      await openSettings(page);
      await openSettingsPage(page, "Export and print");
      await page.waitForTimeout(300);
    },
  },
  {
    name: "vault-config",
    run: async (page) => {
      await ready(page);
      await runCommand(page, "Edit vault configuration…");
      await page.getByText("Folder roles", { exact: true }).waitFor();
    },
  },
  {
    name: "search",
    run: async (page) => {
      await ready(page);
      await searchFor(page, "Nixe");
    },
  },
  {
    // The note margins of the phone layout in live preview (#1401).
    name: "phone-editor",
    run: async (page) => {
      await openPhoneNote(page);
      await narrowToPhone(page);
    },
  },
  {
    name: "phone-reading",
    run: async (page) => {
      await openPhoneNote(page);
      await page
        .getByRole("group", { name: "View mode" })
        .getByRole("button", { name: "Reading" })
        .click();
      await page.locator("article.markdown-body").getByRole("heading").first().waitFor();
      await narrowToPhone(page);
    },
  },
  {
    // The note sheet of the phone layout with the links of the note (#1406).
    name: "phone-note-sheet",
    run: async (page) => {
      await openPhoneNote(page);
      await narrowToPhone(page);
      await page.locator("app-note-bar .note").click();
      const sheet = page.locator(".note-sheet");
      await sheet.getByRole("button", { name: "Links" }).click();
      await sheet.locator(".backlink-count").waitFor();
      // The slide-in of the drawer.
      await page.waitForTimeout(400);
    },
  },
];

/** Selects the first `text` in the text layer of the PDF tab; the middle of the selection. */
async function selectInPdf(page, text) {
  return page
    .locator("app-pdf .textLayer")
    .first()
    .evaluate((layer, wanted) => {
      const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.data.indexOf(wanted);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + wanted.length);
        document.getSelection().removeAllRanges();
        document.getSelection().addRange(range);
        const r = range.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      }
      throw new Error(`not in the PDF: ${wanted}`);
    }, text);
}
