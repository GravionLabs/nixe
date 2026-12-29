// The Tags view on the demo vault: unfold a nested tag and click it, which searches its notes (#2105). The
// rename of a tag from its menu on the scripted vault (#2109).
import type { Page } from "@playwright/test";

import { FAKE_VAULT } from "./fake-vault";
import { test, expect } from "./fixtures";
import { openNote, ready, takeCalls } from "./steps";

test("a click on a tag of the Tags view shows its notes in the search", async ({ page }) => {
  await ready(page);
  await page.getByRole("button", { name: "Tags", exact: true }).click();
  const tree = page.getByRole("tree", { name: "Tags" });
  const filter = page.getByRole("searchbox", { name: "Filter tags by name" });
  await filter.fill("/");
  await expect(tree.locator('[aria-level="2"]').first()).toBeVisible();
  await filter.press("Escape");
  await expect(tree.locator('[aria-level="2"]')).toHaveCount(0);
  await tree
    .getByRole("button", { name: /^Expand / })
    .first()
    .click();
  const nested = tree.getByRole("treeitem").and(page.locator('[aria-level="2"]')).first();
  await nested.locator("button.tag").click();
  await expect(page.getByRole("searchbox", { name: "Search the vault" })).toHaveValue(
    /^tag:#\S+\/\S+$/,
  );
  await expect(page.getByRole("group", { name: "Results" })).toBeVisible();
});

/** The core has the tag under another name now: the next read lists it, and the watcher says so. */
const listTag = (page: Page, tag: string) =>
  page.evaluate((name) => {
    const demo = window.__demo!;
    demo.answer("tag_tree", [
      { tag: "home", count: 1, total: 1 },
      { tag: name, count: 1, total: 2 },
      { tag: `${name}/next`, count: 1, total: 1 },
    ]);
    demo.answer("read_text_file", `# Home\n\nA note with #${name}.\n`);
    demo.emit("vault-changed", [{ path: "Home.md", kind: "modify" }]);
  }, tag);

test("a tag is renamed from its menu, and Undo brings it back", async ({ page }) => {
  const script = { ...FAKE_VAULT, read_text_file: "# Home\n\nA note with #work.\n" };
  await ready(page, { fake: true, script });
  await openNote(page, "Home.md");
  const editor = page.locator(".cm-content");
  await expect(editor).toContainText("#work");
  await page.getByRole("button", { name: "Tags", exact: true }).click();
  const tree = page.getByRole("tree", { name: "Tags" });
  await tree.getByRole("button", { name: "Expand work" }).click();
  await tree.getByRole("button", { name: /^work, 2 notes/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename…" }).click();

  const dialog = page.getByRole("dialog", { name: "Rename tag" });
  const field = dialog.getByRole("textbox", { name: "New name" });
  await expect(field).toBeFocused();
  // The whole tag is selected, so typing replaces it.
  await page.keyboard.type("two words");
  await expect(field).toHaveValue("two words");
  await page.keyboard.press("Enter");
  await expect(dialog.getByText("A tag has no spaces.")).toBeVisible();
  await field.fill("HOME");
  await expect(dialog.getByText("The tag “home” exists")).toBeVisible();
  await field.fill("job");
  await takeCalls(page);
  await dialog.getByRole("button", { name: "Rename" }).click();
  await expect(dialog).toBeHidden();
  const [call] = await takeCalls(page, "rename_tag");
  expect(call!.args).toMatchObject({ from: "work", to: "job" });

  await listTag(page, "job");
  const renamed = tree.locator('button.tag[data-key="job"]');
  await expect(renamed).toBeFocused();
  await expect(tree.locator("button.tag .hx-list-row-label")).toHaveText(["home", "job", "next"]);
  await expect(editor).toContainText("#job");

  const toast = page.getByText("Renamed the tag “work” to “job” in 2 notes.");
  await expect(toast).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await listTag(page, "work");
  await expect(tree.locator("button.tag .hx-list-row-label")).toHaveText(["home", "work", "next"]);
  await expect(editor).toContainText("#work");
  const [undone] = await takeCalls(page, "undo_vault_operation");
  expect(undone!.args).toMatchObject({ id: "c1" });
});
