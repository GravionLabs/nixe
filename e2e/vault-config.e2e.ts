// Edit `.nixe/config.json` in the app: as JSON (#1091: the command, the marks of faults, the save
// and the new folder of a role on the settings page) and in the form (#1094, #1240).
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openPalette, ready } from "./steps";

async function openForm(page: Page) {
  await openPalette(page);
  await page.getByRole("combobox").fill(">Edit vault configuration");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("table", { name: "Folder roles" })).toBeVisible();
}

async function openEditor(page: Page) {
  await ready(page);
  await openForm(page);
  await page.getByRole("button", { name: "JSON", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "JSON of .nixe/config.json" });
  await expect(editor).toBeVisible();
  return editor;
}

async function typeText(page: Page, editor: ReturnType<Page["getByRole"]>, text: string) {
  await editor.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(text);
}

test("a role gets another folder through the editor and the settings show it", async ({ page }) => {
  const editor = await openEditor(page);
  // A vault without the file starts from the configuration in effect.
  await expect(editor).toContainText("schemaVersion");
  await typeText(page, editor, '{"folders": {"areas": "Areas"}}');
  await page.getByRole("button", { name: "Save" }).click();
  await expect(editor).toContainText('"schemaVersion": 1');
  await typeText(page, editor, '{"schemaVersion": 1, "folders": {"areas": "Bereiche"}}');
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Not saved" })).toHaveCount(0);

  await page.keyboard.press("ControlOrMeta+,");
  const region = page.getByRole("region", { name: "Settings" });
  await region
    .getByRole("tree", { name: "Settings" })
    .getByRole("treeitem", { name: "Vault", exact: true })
    .last()
    .click();
  await expect(region).toContainText("Bereiche");
});

test("a missing comma and two roles on one folder are marked and block the save", async ({
  page,
}) => {
  const editor = await openEditor(page);
  await typeText(page, editor, '{"language": "de"\n "folders": {}}');
  await expect(page.locator(".cm-lintRange-error").first()).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "comma may be missing" })).toBeVisible();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Not saved" })).toBeVisible();

  await typeText(page, editor, '{"folders": {"areas": "X", "projects": "X"}}');
  await expect(
    page.getByRole("alert").filter({ hasText: "one role per folder" }).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Not saved. Line 1" })).toContainText(
    "one role per folder",
  );
});

const folderOf = (page: Page, role: string) =>
  page.getByRole("combobox", { name: `Folder of ${role}`, exact: true });
const save = (page: Page) => page.getByRole("button", { name: "Save", exact: true });

test("a role gets another folder in the form and the app offers to rename the folder", async ({
  page,
}) => {
  await page.addInitScript(() => (window.__demoDirs = ["Areas"]));
  await ready(page);
  await openForm(page);
  await folderOf(page, "areas").fill("Areas");
  await save(page).click();
  await expect(save(page)).toBeDisabled();

  await page.evaluate(() => (window.__demoDialog = { asked: [] }));
  await folderOf(page, "areas").fill("Bereiche");
  await save(page).click();
  await expect
    .poll(() => page.evaluate(() => window.__demoDialog?.asked))
    .toEqual(["Rename the folder Areas to Bereiche?"]);
});

test("an own role needs a description, is saved with one and removed again", async ({ page }) => {
  await ready(page);
  await openForm(page);
  await page.getByRole("textbox", { name: "New role" }).fill("recipes");
  await page.keyboard.press("Enter");
  const row = page.getByRole("row").filter({ has: folderOf(page, "recipes") });
  await folderOf(page, "recipes").fill("Recipes");
  await expect(row).toContainText("An own role needs a description.");
  await save(page).click();
  await expect(page.getByRole("alert").filter({ hasText: "Not saved" })).toBeVisible();

  await page.getByRole("textbox", { name: "Description of recipes" }).fill("What I cook");
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  await page.getByRole("button", { name: "Remove role recipes" }).click();
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  await expect(folderOf(page, "recipes")).toHaveCount(0);
});

test("two roles on one folder show at the second one and nothing is saved", async ({ page }) => {
  await ready(page);
  await openForm(page);
  await folderOf(page, "areas").fill("X");
  await folderOf(page, "projects").fill("X");
  const second = page.getByRole("row").filter({ has: folderOf(page, "projects") });
  await expect(second).toContainText("one role per folder");
  await save(page).click();
  await expect(page.getByRole("alert").filter({ hasText: "Not saved" })).toBeVisible();
});

test("unknown keys stay after a save from the form", async ({ page }) => {
  const editor = await openEditor(page);
  await typeText(
    page,
    editor,
    '{"later": {"a": 1}, "folders": {"areas": {"path": "A", "color": "red"}}}',
  );
  await page.getByRole("button", { name: "Form", exact: true }).click();
  await folderOf(page, "areas").fill("B");
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  await page.getByRole("button", { name: "JSON", exact: true }).click();
  await expect(editor).toContainText('"later"');
  await expect(editor).toContainText('"color": "red"');
  await expect(editor).toContainText('"path": "B"');
});

test("the language is changed in the form and is in the saved file", async ({ page }) => {
  await ready(page);
  await openForm(page);
  await page.getByRole("textbox", { name: "Language", exact: true }).fill("de");
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  await page.getByRole("button", { name: "JSON", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "JSON of .nixe/config.json" });
  await expect(editor).toContainText('"language": "de"');
});

test("the format of the weekly and monthly notes is set in the form and is in the saved file", async ({
  page,
}) => {
  await ready(page);
  await openForm(page);
  await page
    .getByRole("textbox", { name: "Format of weekly notes", exact: true })
    .fill("GGGG-[W]WW");
  await page.getByRole("textbox", { name: "Format of monthly notes", exact: true }).fill("YYYY-MM");
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  await page.getByRole("button", { name: "JSON", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "JSON of .nixe/config.json" });
  await expect(editor).toContainText('"format": "GGGG-[W]WW"');
  await expect(editor).toContainText('"format": "YYYY-MM"');
});

test("at 400 px the form does not scroll sideways and works with the keyboard", async ({
  page,
}) => {
  await ready(page);
  await openForm(page);
  await page.setViewportSize({ width: 400, height: 800 });
  const sideways = () =>
    page.locator("app-config-roles").evaluate(
      (el) =>
        [el, ...el.querySelectorAll("input, button")].filter((part) => {
          const box = part.getBoundingClientRect();
          return box.left < 0 || box.right > window.innerWidth + 1;
        }).length,
    );
  await expect.poll(sideways).toBe(0);

  await folderOf(page, "inbox").focus();
  await page.keyboard.type("Pro");
  await expect(page.getByRole("option", { name: "Projects" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(folderOf(page, "inbox")).toHaveValue("Projects");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("textbox", { name: "Description of inbox" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Remove role inbox" })).toBeFocused();
  await page.keyboard.press("ControlOrMeta+S");
  await expect(save(page)).toBeDisabled();
});

test("a draft with a syntax error shows the message instead of the table", async ({ page }) => {
  const editor = await openEditor(page);
  await typeText(page, editor, '{"folders": {');
  await page.getByRole("button", { name: "Form", exact: true }).click();
  await expect(page.getByRole("table", { name: "Folder roles" })).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: "no valid JSON" })).toBeVisible();
  await page.getByRole("button", { name: "Edit as JSON" }).click();
  await expect(editor).toBeVisible();
});
