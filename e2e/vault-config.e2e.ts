// Edit `.nixe/config.json` as JSON in the app (#1091): the command, the marks of faults, the save
// and the new folder of a role on the settings page.
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openPalette, ready } from "./steps";

async function openEditor(page: Page) {
  await ready(page);
  await openPalette(page);
  await page.getByRole("combobox").fill(">Edit vault configuration");
  await page.keyboard.press("Enter");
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
