// The accessibility scan of the main screens (#1390), in the project `light` only (playwright.config.ts).
import type { Page } from "@playwright/test";
import { compareWithBaseline, scan, type Baseline } from "./a11y";
import baselineJson from "./a11y-baseline.json" with { type: "json" };
import { test, expect } from "./fixtures";
import { HOME_TITLE, openNote, openPalette, openSearch, ready, toggleBacklinks } from "./steps";

const baseline: Baseline = baselineJson;

// Each screen ends on content that arrives late, so that the scan sees the finished screen.
const SCREENS: Record<string, (page: Page) => Promise<void>> = {
  start: async (page) => {
    await expect(page.getByRole("tab", { name: HOME_TITLE, selected: true })).toBeVisible();
    await expect(page.locator(".cm-content")).toContainText("Welcome to the demo vault");
  },
  editor: async (page) => {
    await openNote(page, "Ideas.md");
    await expect(page.locator(".cm-content")).toContainText("A graph of the notes");
    // The Git state of the tree arrives late; the color of a changed, selected row is in the baseline.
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
};

for (const [name, open] of Object.entries(SCREENS)) {
  test(`the ${name} screen has no new serious accessibility violation`, async ({ page }) => {
    await ready(page);
    await open(page);
    expect(compareWithBaseline(name, await scan(page), baseline)).toEqual([]);
  });
}

test("the baseline names only scanned screens", () => {
  expect(Object.keys(baseline).filter((name) => !(name in SCREENS))).toEqual([]);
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
