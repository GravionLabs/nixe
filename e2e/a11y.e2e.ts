// The accessibility scan of the main screens (#1390): all rules in the project `light`, the contrast
// again in the project `dark` (#1869), where the baseline key of a screen ends in ` (dark)`.
import type { Page } from "@playwright/test";
import { compareWithBaseline, scan, type Baseline } from "./a11y";
import baselineJson from "./a11y-baseline.json" with { type: "json" };
import { test, expect } from "./fixtures";
import { HOME_TITLE, openNote, openPalette, openSearch, ready, toggleBacklinks } from "./steps";

const baseline: Baseline = baselineJson;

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
  "phone-note": phoneNote,
  "phone-drawer": async (page) => {
    await phoneNote(page);
    await page.getByRole("button", { name: "Menu" }).click();
    const drawer = page.locator("app-mobile-drawer");
    await expect(drawer.getByRole("button", { name: "Sync" })).toBeVisible();
    await expect(drawer.getByRole("treeitem").first()).toBeVisible();
  },
};

const DARK = " (dark)";

for (const [name, open] of Object.entries(SCREENS)) {
  test(`the ${name} screen has no new serious accessibility violation`, async ({
    page,
  }, testInfo) => {
    await ready(page);
    await open(page);
    // Only the colors differ between the themes, so `dark` checks the contrast alone.
    const dark = testInfo.project.name === "dark";
    const violations = await scan(page, dark ? ["color-contrast"] : undefined);
    expect(compareWithBaseline(dark ? name + DARK : name, violations, baseline)).toEqual([]);
  });
}

test("the baseline names only scanned screens", () => {
  expect(Object.keys(baseline).filter((key) => !(key.replace(DARK, "") in SCREENS))).toEqual([]);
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

test("the contrast scan sees the color theme of the project", async ({ page }, testInfo) => {
  // Readable in the light theme, gray on near black in the dark one.
  await page.setContent(
    fixturePage(
      "<style>body{background:#fff;color:#000}@media (prefers-color-scheme:dark){body{background:#111;color:#333}}</style><p>Text</p>",
    ),
  );
  const rules = (await scan(page, ["color-contrast"])).map((v) => v.rule);
  expect(rules).toEqual(testInfo.project.name === "dark" ? ["color-contrast"] : []);
});
