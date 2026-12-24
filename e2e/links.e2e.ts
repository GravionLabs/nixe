// The Links view (#516, #678) on the link notes of the fixture vault: the navigation column with
// its collections and tags, the unread inbox, cards and table, mark as read, and the two ways to
// open a link.
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { parse } from "yaml";

import { test, expect } from "./fixtures";
import { FAKE_VAULT } from "./fake-vault";
import { ready, takeCalls } from "./steps";

const COLUMNS = [
  "file.name",
  "title",
  "site",
  "tags",
  "saved",
  "status",
  "url",
  "description",
  "favicon",
  "archive",
  "pinned",
];

const fixture = (name: string) => readFileSync(`fixtures/vault/Links/${name}.md`, "utf8");

/** The row `base_query` answers for a link note of the fixture vault. */
function row(name: string) {
  const values = parse(/^---\n([\s\S]*?)\n---/.exec(fixture(name))![1]!) as Record<string, unknown>;
  return {
    path: `Links/${name}.md`,
    cover: null,
    cells: COLUMNS.map((id) => {
      const value = id === "file.name" ? name : (values[id] ?? null);
      return { type: Array.isArray(value) ? "list" : "text", value };
    }),
  };
}

test("the navigation, the unread inbox, the table, mark as read and opening a link", async ({
  page,
}) => {
  await ready(page, {
    fake: true,
    script: {
      ...FAKE_VAULT,
      base_query: {
        view: "Links",
        columns: COLUMNS.map((id) => ({ id, label: id })),
        rows: [row("Unread Page"), row("Example Article")],
        grouping: null,
        unsupported: [],
      },
      read_text_file: fixture("Unread Page"),
      list_folders: ["Recipes", "Recipes/Cakes"],
      link_colors: {},
      search_notes: [],
      link_reader_notes: [],
      link_archive_states: {},
    },
  });
  await page.locator('hx-activity-bar:not(.panel-rail) [data-id="links"]').click();
  await expect(page.getByRole("tab", { name: "Links", selected: true })).toBeVisible();

  // The Dashboard is the default page of the navigation column.
  const navigation = page.locator("app-links-navigation");
  const entry = (name: string) => navigation.getByRole("button", { name, exact: true });
  const heading = page.locator("app-links").getByRole("heading", { level: 1 });
  await expect(heading).toHaveText("Dashboard");
  await expect(entry("Dashboard")).toHaveAttribute("aria-current", "page");

  // The column is a list: the arrow keys move through it and Enter opens an entry.
  await entry("Dashboard").focus();
  await page.keyboard.press("ArrowDown");
  await expect(entry("Links")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(heading).toHaveText("Links");

  // Unread is the default: the read article is not in it.
  const cards = page.getByRole("grid", { name: "Links" });
  await expect(cards.getByRole("row")).toHaveCount(1);
  await expect(cards).toHaveAttribute("aria-multiselectable", "true");
  await expect(cards).toContainText("Unread Page");
  await expect(cards).toContainText("later");

  await page.getByRole("group", { name: "Status" }).getByText("All").click();
  await expect(cards.getByRole("row")).toHaveCount(2);
  await navigation.locator("button.tag", { hasText: "reading" }).click();
  await expect(heading).toHaveText("Tag: reading");
  await expect(cards.getByRole("row")).toHaveCount(1);
  await expect(cards).toContainText("example.com");

  const recipes = navigation.locator('button.collection[title="Recipes"]');
  await expect(recipes).toContainText("0");
  await navigation.getByRole("button", { name: "Collapse Recipes" }).click();
  await expect(navigation.locator('button.collection[title="Recipes/Cakes"]')).toHaveCount(0);
  await recipes.click();
  await expect(heading).toHaveText("Collection: Recipes");
  await expect(page.locator("app-links")).toContainText("No links match the filters.");

  await entry("Links").click();
  await navigation.getByRole("searchbox", { name: "Search for Links" }).fill("vault-first");
  await expect(cards.getByRole("row")).toHaveCount(1);
  await expect(cards).toContainText("Example Article");
  await navigation.getByRole("searchbox", { name: "Search for Links" }).fill("");
  await expect(cards.getByRole("row")).toHaveCount(2);

  await page.getByRole("group", { name: "Layout" }).getByText("Table").click();
  const table = page.getByRole("table", { name: "Links" });
  await expect(table.getByRole("columnheader")).toHaveText([
    "Title",
    "Site",
    "Tags",
    "Saved",
    "Archive",
    "Status",
    "Actions",
  ]);

  await takeCalls(page);
  await table.getByRole("button", { name: "Mark Unread Page read" }).click();
  await expect(table.getByRole("button", { name: "Mark Unread Page unread" })).toBeVisible();
  await expect
    .poll(async () => (await takeCalls(page, "replace_text_file"))[0]?.args?.["content"])
    .toBe(fixture("Unread Page").replace("status: unread", "status: read"));

  await table.getByRole("button", { name: "Unread Page", exact: true }).click({
    modifiers: ["ControlOrMeta"],
  });
  // The demo build records what the app wants to open (`src/demo/tauri/opener.ts`).
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { __demoOpened?: string[] }).__demoOpened ?? []),
    )
    .toEqual(["https://example.org/unread"]);

  await table.getByRole("button", { name: "Unread Page", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Unread Page", selected: true })).toBeVisible();
});

test("Enter in the search field of the column opens the vault search", async ({ page }) => {
  await ready(page, {
    fake: true,
    script: {
      ...FAKE_VAULT,
      base_query: { view: "Links", columns: [], rows: [], grouping: null, unsupported: [] },
      list_folders: [],
      link_colors: {},
      search_notes: [],
      link_reader_notes: [],
      link_archive_states: {},
    },
  });
  await page.locator('hx-activity-bar:not(.panel-rail) [data-id="links"]').click();
  const field = page.getByRole("searchbox", { name: "Search for Links" });
  await field.fill("reader text");
  await takeCalls(page);
  await field.press("Enter");
  await expect(page.locator("app-search")).toBeVisible();
  await expect
    .poll(async () => (await takeCalls(page, "search_notes"))[0]?.args?.["query"])
    .toBe("reader text");
});

/** The demo has no network: every favicon is answered with an empty picture. */
async function favicons(page: Page): Promise<void> {
  await page.route("**/favicon.ico", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>',
    }),
  );
}

test("the Dashboard of the demo vault: tiles, rows and View All", async ({ page }, testInfo) => {
  await favicons(page);
  await ready(page);
  await page.locator('hx-activity-bar:not(.panel-rail) [data-id="links"]').click();
  const dashboard = page.locator("app-links-dashboard");
  await expect(dashboard.locator(".tile")).toHaveText([
    /5\s*Links/,
    /2\s*Collections/,
    /5\s*Tags/,
    /0\s*Pinned/,
  ]);
  const recent = dashboard.getByRole("grid", { name: "Recent Links" });
  await expect(recent.getByRole("row")).toHaveCount(5);
  await expect(recent.getByRole("row").first()).toContainText("Plain text lasts");
  await expect(dashboard.getByRole("heading", { level: 2 })).toHaveText([
    "Recent Links",
    "Reading",
    "Recipes",
  ]);
  await expect(page.locator(".paste-hint")).toContainText("or paste a URL with");
  await expect(page.locator(".paste-hint hx-kbd")).toContainText(/Ctrl|⌘/);
  await testInfo.attach("links-dashboard", {
    body: await page.screenshot(),
    contentType: "image/png",
  });

  // A row that has more cards than fit scrolls sideways.
  await page.setViewportSize({ width: 800, height: 700 });
  await expect.poll(() => recent.evaluate((row) => row.scrollWidth > row.clientWidth)).toBe(true);

  await dashboard.getByRole("button", { name: "View All links of Recipes" }).click();
  await expect(page.locator("app-links").getByRole("heading", { level: 1 })).toHaveText(
    "Collection: Recipes",
  );
  await expect(page.getByRole("grid", { name: "Links" }).getByRole("row")).toHaveCount(2);
});

test("a collection of the demo: new, color from the keyboard menu and a drag target", async ({
  page,
}) => {
  await favicons(page);
  await ready(page);
  await page.locator('hx-activity-bar:not(.panel-rail) [data-id="links"]').click();
  const navigation = page.locator("app-links-navigation");
  const collection = (path: string) => navigation.locator(`button.collection[title="${path}"]`);
  await expect(collection("Recipes").locator(".color")).toHaveAttribute("data-color", "orange");

  await navigation.getByRole("button", { name: "New collection" }).click();
  const name = navigation.getByLabel("Collection name");
  await expect(name).toBeFocused();
  await name.fill("recipes");
  await name.press("Enter");
  await expect(navigation).toContainText("exists already");
  await name.fill("Travel");
  await name.press("Enter");
  await expect(name).toHaveCount(0);
  await expect(page.locator("app-links").getByRole("heading", { level: 1 })).toHaveText(
    "Collection: Travel",
  );
  // The first color that no collection uses.
  await expect(collection("Travel").locator(".color")).toHaveAttribute("data-color", "red");

  await collection("Travel").focus();
  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu", { name: "Collection actions" });
  await expect(menu.getByRole("menuitem", { name: "Rename" })).toBeFocused();
  // Down to "Color", Right into its submenu.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  const teal = page.getByRole("menuitem", { name: "Teal" });
  await expect(teal).toBeInViewport();
  await teal.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect(collection("Travel").locator(".color")).toHaveAttribute("data-color", "teal");
  await expect(collection("Travel")).toBeFocused();

  // A card on its way to a collection marks it; Escape drops nothing.
  await navigation.getByRole("button", { name: "Dashboard" }).click();
  const card = page.getByRole("grid", { name: "Recent Links" }).getByRole("row").first();
  const from = (await card.locator(".cover").boundingBox())!;
  const to = (await collection("Travel").boundingBox())!;
  await page.mouse.move(from.x + 10, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
  await expect(collection("Travel")).toHaveClass(/drop-target/);
  await expect(page.locator(".drag-label")).toContainText("Plain text lasts");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".drag-label")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Links", selected: true })).toBeVisible();
});

test("a collection of the demo moves by its menu and by a drag, with its color", async ({
  page,
}) => {
  await favicons(page);
  await ready(page);
  await page.locator('hx-activity-bar:not(.panel-rail) [data-id="links"]').click();
  const navigation = page.locator("app-links-navigation");
  const collection = (path: string) => navigation.locator(`button.collection[title="${path}"]`);

  await navigation.getByRole("button", { name: "Actions of Recipes" }).click();
  await page.getByRole("menuitem", { name: "Move…" }).click();
  const dialog = page.getByRole("dialog", { name: "Move “Recipes”" });
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect(dialog).toContainText("The collection is in this folder already");
  await dialog.getByRole("combobox", { name: "Move into" }).click();
  await page.getByRole("option", { name: "Links/Reading" }).click();
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const moved = collection("Reading/Recipes");
  await expect(moved.locator(".color")).toHaveAttribute("data-color", "orange");

  const from = (await moved.boundingBox())!;
  const to = (await navigation.locator(".section-head h2").boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
  await expect(navigation.locator(".section-head")).toHaveClass(/drop-target/);
  await page.mouse.up();
  await expect(collection("Recipes").locator(".color")).toHaveAttribute("data-color", "orange");
  await expect(moved).toHaveCount(0);
});

test("New Link saves a URL in the demo, shows its card and finds it again", async ({ page }) => {
  await favicons(page);
  await ready(page);
  await page.locator('hx-activity-bar:not(.panel-rail) [data-id="links"]').click();
  const navigation = page.locator("app-links-navigation");
  await navigation.getByRole("button", { name: "New Link" }).click();
  const dialog = page.getByRole("dialog", { name: "New link" });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toContainText("A link needs a URL.");

  await dialog.getByLabel("URL").fill("https://example.com/soup");
  await dialog.getByLabel("Tags", { exact: true }).fill("food");
  await dialog.getByLabel("Tags", { exact: true }).press("Enter");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  const cards = page.getByRole("grid", { name: "Links" });
  const saved = cards.getByRole("row").filter({ hasText: "example.com-soup" });
  await expect(saved).toContainText("food");

  // The same URL again opens the saved note.
  await navigation.getByRole("button", { name: "New Link" }).click();
  await dialog.getByLabel("URL").fill("https://example.com/soup");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Already saved: example.com-soup.md")).toBeVisible();
  await expect(page.getByRole("tab", { name: /example\.com-soup/ })).toBeVisible();
});
