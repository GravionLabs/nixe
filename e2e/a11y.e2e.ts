// The accessibility scan of the main screens (#1390): all rules in the project `light`, the contrast
// again in the project `dark` (#1869), where the baseline key of a screen ends in ` (dark)`. Both
// projects run the control contrast check of Helix on every screen (#2213).
import type { Page } from "@playwright/test";
import {
  compareControls,
  compareWithBaseline,
  scan,
  scanControls,
  type Baseline,
  type ContrastBaseline,
} from "./a11y";
import baselineJson from "./a11y-baseline.json" with { type: "json" };
import contrastJson from "./contrast-baseline.json" with { type: "json" };
import { CODE_NOTE, FAKE_VAULT } from "./fake-vault";
import { test, expect } from "./fixtures";
import { HOME_TITLE, openNote, openPalette, openSearch, ready, toggleBacklinks } from "./steps";

const baseline: Baseline = baselineJson;
const contrast = contrastJson as unknown as ContrastBaseline;

const openView = (page: Page, id: string): Promise<void> =>
  page.locator(`hx-activity-bar:not(.panel-rail) [data-id="${id}"]`).click();

const runCommand = async (page: Page, title: string): Promise<void> => {
  await openPalette(page);
  await page.getByRole("combobox").fill(`>${title}`);
  await page.getByRole("option", { name: title }).first().click();
};

/** Opens a note on the desktop layout, where the tree is, then narrows the window to a phone. */
const phoneNote = async (page: Page): Promise<void> => {
  await openNote(page, "Home.md");
  await expect(page.locator(".cm-content")).toContainText("Welcome to the demo vault");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("app-mobile-shell")).toBeVisible();
  await expect(page.locator("app-note-bar")).toBeVisible();
};

/** Two books and their base with a table, a cards, a list and a kanban view; the demo vault has no base. */
const BOOKS: Record<string, string> = {
  "Books.base": `filters: type == "book"
views:
  - type: table
    name: All books
    order: [file.name, author]
  - type: cards
    name: Shelf
    image: note.cover
    order: [file.name, author]
  - type: list
    name: Reading list
    order: [file.name, author]
  - type: kanban
    name: Board
    groupBy: { property: author, direction: ASC }
    order: [file.name, author]
`,
  "Books/Emma.md": `---\ntype: book\nauthor: Jane Austen\ncover: "#7a5c99"\n---\n\n# Emma\n`,
  "Books/Walden.md": `---\ntype: book\nauthor: Henry David Thoreau\ncover: "#8a8f3c"\n---\n\n# Walden\n`,
};

/** Starts the demo vault again with the books and opens their base from the Bases view. */
const openBase = async (page: Page): Promise<void> => {
  await page.addInitScript((notes) => (window.__demoNotes = notes), BOOKS);
  await ready(page);
  await openView(page, "bases");
  await page.getByRole("list", { name: "Bases" }).getByRole("button", { name: "Books" }).click();
  const table = page.getByRole("table", { name: "Books.base" });
  await expect(table.getByRole("button", { name: "Emma", exact: true })).toBeVisible();
};

/** Opens a file of the demo vault through the hook of the dev build (`app.config.ts`). */
const openFile = (page: Page, hook: "openPdf" | "openEpub", path: string): Promise<void> =>
  page.evaluate(
    ([name, file]) =>
      (window as unknown as { __nixeDev: Record<string, (p: string) => Promise<void>> }).__nixeDev[
        name!
      ]!(file!),
    [hook, path],
  );

/** The demo vault has no problems; this report gives every list of the health tab a row. */
const HEALTH = {
  brokenLinks: [{ source: "Home.md", line: 3, context: "See [[Missing]]." }],
  missingAnchors: [{ source: "Home.md", line: 5, context: "See [[Ideas#Gone]]." }],
  orphans: [{ path: "Orphan.md", title: "Orphan" }],
  duplicates: [{ name: "Note", paths: ["Note.md", "Projects/Note.md"] }],
  unusedAttachments: ["assets/unused.png"],
  largeAttachments: [],
};

// Each screen ends on content that arrives late, so that the scan sees the finished screen.
const SCREENS: Record<string, (page: Page) => Promise<void>> = {
  start: async (page) => {
    await expect(page.getByRole("tab", { name: HOME_TITLE, selected: true })).toBeVisible();
    await expect(page.locator(".cm-content")).toContainText("Welcome to the demo vault");
  },
  editor: async (page) => {
    await openNote(page, "Ideas.md");
    await expect(page.locator(".cm-content")).toContainText("A graph of the notes");
    // The Git state of the tree arrives late; the scan checks the color of a changed, selected row.
    await expect(page.locator(".git-m").first()).toBeVisible();
  },
  "command-palette": async (page) => {
    await openPalette(page);
    await expect(page.getByRole("option").first()).toBeVisible();
  },
  search: openSearch,
  backlinks: async (page) => {
    await toggleBacklinks(page);
    await expect(page.getByRole("region", { name: "Backlinks" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Outgoing links" })).toBeVisible();
  },
  settings: async (page) => {
    await page.keyboard.press("ControlOrMeta+,");
    await expect(page.getByRole("region", { name: "Settings" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Themes and snippets" })).toBeVisible();
  },
  graph: async (page) => {
    await page.getByRole("button", { name: "Graph", exact: true }).click();
    const canvas = page.getByRole("img", { name: "Graph of the notes and their links" });
    await expect(canvas.or(page.getByText("The graph needs WebGL")).first()).toBeVisible();
  },
  "phone-drawer-tags": async (page) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Menu" }).click();
    const drawer = page.locator("app-mobile-drawer");
    await drawer.getByRole("button", { name: "Tags", exact: true }).click();
    await expect(drawer.getByRole("treeitem").first()).toBeVisible();
  },
  "new-vault": async (page) => {
    await openPalette(page);
    await page.getByRole("combobox").fill(">New vault");
    await page.getByRole("option", { name: /New vault/ }).click();
    const dialog = page.getByRole("dialog", { name: "New vault" });
    await expect(dialog.getByRole("checkbox", { name: "PARA" })).toBeVisible();
  },
  "git-review": async (page) => {
    await openView(page, "git");
    await page.getByLabel("Suggestions waiting for review").getByRole("button").click();
    await expect(page.getByRole("button", { name: "Finish review" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Selected note" })).toContainText(
      "things to try next",
    );
  },
  links: async (page) => {
    // The link notes of the demo name images of hosts that do not exist.
    await page.route(/^https?:\/\/[^/]+\.example\//, (route) => route.fulfill({ status: 204 }));
    await openView(page, "links");
    await expect(page.getByRole("region", { name: "Recent Links" })).toBeVisible();
  },
  history: async (page) => {
    await openNote(page, "Projects");
    await openNote(page, "Nixe.md");
    await openView(page, "history");
    const versions = page.getByLabel("Versions", { exact: true }).first();
    await versions.getByRole("button").nth(1).click();
    await expect(page.getByLabel("Changed lines").first()).toBeVisible();
  },
  terminal: async (page) => {
    await openNote(page, "Ideas.md");
    // The first use asks to enable the terminal; the demo dialog says yes.
    await page.evaluate(() => (window.__demoDialog = { ask: true }));
    await runCommand(page, "Toggle terminal");
    const panel = page.getByRole("tabpanel", { name: "Terminal 1" });
    await expect(panel.getByRole("textbox")).toBeFocused();
  },
  "script-trust": async (page) => {
    await openNote(page, "Ideas.md");
    await runCommand(page, "Script: summarize");
    const dialog = page.getByRole("dialog", { name: /Trust the script summarize/ });
    await expect(dialog.getByRole("button", { name: "Trust and run" })).toBeVisible();
  },
  // The colors of highlighted code in both themes (#2025): a keyword, a name, a string, a comment and
  // an added line of a diff.
  "code-block": async (page) => {
    await ready(page, { fake: true, script: { ...FAKE_VAULT, read_text_file: CODE_NOTE } });
    await openNote(page, "Home.md");
    await expect(page.locator(".cm-live-code-block")).toHaveCount(4);
    await expect(page.locator(".hljs-addition")).toBeVisible();
  },
  "phone-note": phoneNote,
  "phone-drawer": async (page) => {
    await phoneNote(page);
    await page.getByRole("button", { name: "Menu" }).click();
    const drawer = page.locator("app-mobile-drawer");
    await expect(drawer.getByRole("button", { name: "Sync" })).toBeVisible();
    await expect(drawer.getByRole("treeitem").first()).toBeVisible();
  },
  tasks: async (page) => {
    await openView(page, "tasks");
    await expect(page.getByRole("checkbox", { name: "A graph of the notes" })).toBeVisible();
  },
  tags: async (page) => {
    await openView(page, "tags");
    const tree = page.getByRole("tree", { name: "Tags" });
    await expect(tree.getByRole("treeitem").first()).toBeVisible();
  },
  // With both hints: the vault has no Git, and the new name exists.
  "tag-rename": async (page) => {
    await ready(page, { fake: true, script: { ...FAKE_VAULT, git_vault_status: null } });
    await openView(page, "tags");
    await page.getByRole("button", { name: "Actions for tag work" }).click();
    await page.getByRole("menuitem", { name: "Rename…" }).click();
    const dialog = page.getByRole("dialog", { name: "Rename tag" });
    await dialog.getByRole("textbox", { name: "New name" }).fill("home");
    await expect(dialog.getByText("cannot be undone")).toBeVisible();
    await expect(dialog.getByText("both become one")).toBeVisible();
  },
  "tag-menu": async (page) => {
    await openView(page, "tags");
    await page.getByRole("button", { name: "Actions for tag work" }).click();
    await expect(page.getByRole("menuitem", { name: "Rename…" })).toBeVisible();
  },
  "base-table": openBase,
  "base-cards": async (page) => {
    await openBase(page);
    await page.getByText("Shelf", { exact: true }).click();
    const cards = page.getByRole("region", { name: "Books.base" });
    await expect(cards.getByRole("article")).toHaveCount(2);
  },
  "base-list": async (page) => {
    await openBase(page);
    await page.getByText("Reading list", { exact: true }).click();
    const list = page.getByRole("region", { name: "Books.base" });
    await expect(list.getByRole("listitem")).toHaveCount(2);
  },
  "base-kanban": async (page) => {
    await openBase(page);
    await page.getByText("Board", { exact: true }).click();
    const board = page.getByRole("region", { name: "Books.base" });
    await expect(board.getByRole("article")).toHaveCount(2);
  },
  "vault-health": async (page) => {
    await ready(page, { fake: true, script: { ...FAKE_VAULT, vault_health: HEALTH } });
    await runCommand(page, "Vault health");
    for (const name of [
      "Broken links",
      "Missing headings and blocks",
      "Orphan notes",
      "Unused attachments",
    ]) {
      await expect(page.getByRole("region", { name }).getByRole("button")).toBeVisible();
    }
    const duplicates = page.getByRole("region", { name: "Duplicate basenames" });
    await expect(duplicates.getByRole("button")).toHaveCount(2);
  },
  bookmarks: async (page) => {
    await openNote(page, "Ideas.md");
    const star = page.getByRole("button", { name: "Bookmark the note (or remove it)" });
    await star.click();
    await expect(star).toHaveAttribute("aria-pressed", "true");
    await openView(page, "bookmarks");
    const tree = page.getByRole("tree", { name: "Bookmarks" });
    await expect(tree.getByRole("button", { name: /Ideas/ })).toBeVisible();
  },
  pdf: async (page) => {
    await openFile(page, "openPdf", "/demo/Notes/assets/doc.pdf");
    const first = page.locator('app-pdf .page[data-page-number="1"][data-loaded="true"]');
    await expect(first.locator(".textLayer")).toContainText("sample PDF");
  },
  epub: async (page) => {
    await openFile(page, "openEpub", "/demo/Notes/Books/sample.epub");
    const toc = page.getByRole("navigation", { name: "Table of contents" });
    await expect(toc.getByRole("button", { name: "Chapter 1" })).toBeVisible();
    // The text of the book arrives later than its table of contents, in frames of its own.
    await expect
      .poll(async () => {
        const texts = await Promise.all(
          page.frames().map((frame) =>
            frame
              .locator("body")
              .textContent()
              .catch(() => ""),
          ),
        );
        return texts.join(" ");
      })
      .toContain("This is chapter 1");
  },
  "mind-map": async (page) => {
    await openNote(page, "Ideas.md");
    await expect(page.locator(".cm-content")).toContainText("A graph of the notes");
    await runCommand(page, "Create mind map of this note");
    const map = page.getByRole("tree", { name: "Mind map" });
    await expect(map.getByRole("treeitem", { name: /Writing/ }).first()).toBeVisible();
  },
  "phone-tab-overview": async (page) => {
    await openNote(page, "Projects");
    // A double click keeps the tab; a single click would reuse it for the next note.
    await page.getByRole("treeitem").filter({ hasText: "Nixe" }).first().dblclick();
    // The note behind the overview is one without code: axe reads the dimmed page as well.
    await openNote(page, "Helix.md");
    await expect(page.locator(".cm-content")).toContainText("The design system of Nixe");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("app-note-bar .tabs").click();
    const tabs = page.locator(".tab-overview [hx-list-row]");
    await expect(tabs.filter({ hasText: "Nixe" })).toBeVisible();
    await expect(tabs.filter({ hasText: "Helix" })).toBeVisible();
  },
};

const DARK = " (dark)";

for (const [name, open] of Object.entries(SCREENS)) {
  test(
    `the ${name} screen has no new serious accessibility violation`,
    { tag: "@theme" },
    async ({ page }, testInfo) => {
      await ready(page);
      await open(page);
      // Only the colors differ between the themes, so `dark` checks the contrast alone, of text and controls.
      const dark = testInfo.project.name === "dark";
      const violations = await scan(page, dark ? ["color-contrast"] : undefined);
      const controls = await scanControls(page);
      expect([
        ...compareWithBaseline(dark ? name + DARK : name, violations, baseline),
        ...compareControls(name, dark ? "dark" : "light", controls, contrast),
      ]).toEqual([]);
    },
  );
}

test("the baseline names only scanned screens", () => {
  expect(Object.keys(baseline).filter((key) => !(key.replace(DARK, "") in SCREENS))).toEqual([]);
});

test("every contrast baseline entry has a reason and names only scanned screens", () => {
  for (const [key, { reason, found }] of Object.entries(contrast)) {
    expect(reason.trim(), `reason of ${key}`).not.toBe("");
    expect(Object.keys(found).filter((screen) => !(screen in SCREENS))).toEqual([]);
    expect(
      Object.values(found).every(([light, dark]) => light + dark > 0),
      `screens of ${key}`,
    ).toBe(true);
  }
});

const fixturePage = (body: string): string =>
  `<!doctype html><html lang="en"><head><title>Fixture</title></head><body><main><h1>Fixture</h1>${body}</main></body></html>`;

test("the scan reports a control without an accessible name", async ({ page }) => {
  await page.setContent(fixturePage('<button></button><button aria-label="Named"></button>'));
  const violations = await scan(page);
  expect(violations.map((v) => v.rule)).toEqual(["button-name"]);
  expect(compareWithBaseline("fixture", violations, {})).toEqual([
    expect.stringContaining('new violation on "fixture": button-name'),
  ]);
});

test("a baselined violation passes and one that is gone fails as stale", async ({ page }) => {
  const known: Baseline = { fixture: ["button-name"] };
  await page.setContent(fixturePage("<button></button>"));
  expect(compareWithBaseline("fixture", await scan(page), known)).toEqual([]);

  await page.setContent(fixturePage("<button>Named</button>"));
  expect(compareWithBaseline("fixture", await scan(page), known)).toEqual([
    expect.stringContaining('"fixture": button-name no longer occurs'),
  ]);
});

test(
  "the contrast scan sees the color theme of the project",
  { tag: "@theme" },
  async ({ page }, testInfo) => {
    // Readable in the light theme, gray on near black in the dark one.
    await page.setContent(
      fixturePage(
        "<style>body{background:#fff;color:#000}@media (prefers-color-scheme:dark){body{background:#111;color:#333}}</style><p>Text</p>",
      ),
    );
    const rules = (await scan(page, ["color-contrast"])).map((v) => v.rule);
    expect(rules).toEqual(testInfo.project.name === "dark" ? ["color-contrast"] : []);
  },
);

// A color of a control set on purpose, as an app could: the border of an outlined button on its surface.
const FAINT = `<style>button { background: transparent; color: #000; border: 1px solid #eee }
body { background: #fff }</style><button class="faint">Save</button>`;

test("the control check reports a control with a faint color", async ({ page }) => {
  await page.setContent(fixturePage(FAINT));
  const controls = await scanControls(page);
  expect(controls.map((c) => c.key)).toEqual(["button.faint"]);
  expect(compareControls("fixture", "light", controls, {})).toEqual([
    expect.stringContaining('new faint control "button.faint" on "fixture" (light): 1 found'),
  ]);
});

test("a baselined faint control passes and one that is gone fails as stale", async ({ page }) => {
  const known: ContrastBaseline = {
    "button.faint": { reason: "test", found: { fixture: [1, 0] } },
  };
  await page.setContent(fixturePage(FAINT));
  expect(compareControls("fixture", "light", await scanControls(page), known)).toEqual([]);

  await page.setContent(fixturePage(FAINT.replace("#eee", "#000")));
  expect(compareControls("fixture", "light", await scanControls(page), known)).toEqual([
    expect.stringContaining("stale entry in e2e/contrast-baseline.json"),
  ]);
});
