// Interaction tests on the scripted fake variant: the page answers only what `FAKE_VAULT` gives, and
// a test asserts an action by the call it made (#401, #405).
import { test, expect } from "./fixtures";
import { FAKE_NOTE, FAKE_TEXT, FAKE_VAULT } from "./fake-vault";
import { openNote, openPalette, ready, takeCalls, type Call } from "./steps";

test.beforeEach(async ({ page }) => {
  await ready(page, { fake: true, script: FAKE_VAULT });
});

test("the palette takes the focus, Escape closes it and the focus returns to the opener", async ({
  page,
}) => {
  const opener = page.getByRole("treeitem", { name: "Home", exact: true });
  await opener.focus();
  await openPalette(page);
  await expect(page.getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("combobox")).toBeHidden();
  await expect(opener).toBeFocused();
});

for (const width of [1280, 720]) {
  test(`the palette lists the commands under group headings in a full-width input at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await openPalette(page);
    const input = page.getByRole("combobox");
    await input.fill(">");
    const list = page.getByRole("listbox");
    await expect(list.locator(".hx-quick-pick-heading", { hasText: "File" })).toBeVisible();
    await expect(list.locator(".hx-quick-pick-heading", { hasText: "View" })).toBeVisible();
    const inputBox = await input.boundingBox();
    const listBox = await list.boundingBox();
    expect(inputBox!.width).toBeGreaterThan(listBox!.width - 24);
    // The headings are no options: the selection stays on a command row.
    const headings = await list.locator(".hx-quick-pick-heading").allTextContents();
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("ArrowDown");
      const selected = list.locator("[role=option][aria-selected=true]");
      await expect(selected).toHaveCount(1);
      const text = (await selected.innerText()).trim();
      expect(headings.some((h) => text === h.trim())).toBe(false);
    }
  });
}

test("editing a note saves it with replace_text_file over the text it was opened with", async ({
  page,
}) => {
  await openNote(page, "Home.md");
  const editor = page.locator(".cm-content");
  await expect(editor).toContainText("A note of the fake vault.");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await takeCalls(page);
  await page.keyboard.type("Added by the test.");
  // A checked write: it goes through only while the disk holds what the editor showed (#1666).
  const writes: Call[] = [];
  await expect
    .poll(async () => {
      writes.push(...(await takeCalls(page, "replace_text_file")));
      return writes.at(-1)?.args;
    })
    .toEqual({
      path: FAKE_NOTE,
      expected: expect.any(String),
      content: expect.stringContaining("Added by the test."),
    });
  expect(writes[0]!.args!["expected"]).toBe(FAKE_TEXT);
});

test("the clone dialog focuses the URL, Enter clones and only Escape closes it, not the mask", async ({
  page,
}) => {
  await page.evaluate(() => {
    window.__demo!.answer("git_clone_vault", "/demo");
    window.__demoDialog = { open: "/tmp/vaults" };
  });
  await openPalette(page);
  await page.getByRole("combobox").fill(">Clone vault");
  await page.getByRole("option", { name: /Clone vault/ }).click();
  const dialog = page.getByRole("dialog", { name: "Clone vault" });
  const url = dialog.getByRole("textbox", { name: "Repository URL" });
  await expect(url).toBeFocused();
  // A click on the mask, beside the dialog, keeps it open.
  await page.mouse.click(10, 400);
  await expect(url).toBeVisible();
  await expect(page.locator(".hx-dialog-backdrop")).toBeVisible();
  await url.focus();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await openPalette(page);
  await page.getByRole("combobox").fill(">Clone vault");
  await page.getByRole("option", { name: /Clone vault/ }).click();
  await url.fill("https://github.com/owner/notes.git");
  await dialog.getByRole("button", { name: "Choose folder…" }).click();
  await expect(dialog.getByRole("textbox", { name: "Target folder" })).toHaveValue("/tmp/vaults");
  await url.press("Enter");
  await expect
    .poll(async () => (await takeCalls(page, "git_clone_vault")).at(-1)?.args)
    .toEqual({ url: "https://github.com/owner/notes.git", parent: "/tmp/vaults" });
});

test("the clone dialog says what is missing on Enter and clones nothing", async ({ page }) => {
  await openPalette(page);
  await page.getByRole("combobox").fill(">Clone vault");
  await page.getByRole("option", { name: /Clone vault/ }).click();
  const dialog = page.getByRole("dialog", { name: "Clone vault" });
  const url = dialog.getByRole("textbox", { name: "Repository URL" });
  await url.fill("git@github.com:owner/notes.git");
  await takeCalls(page);
  await url.press("Enter");
  await expect(url).toHaveAttribute("aria-invalid", "true");
  await expect(dialog.getByText("Enter an HTTPS URL of github.com")).toBeVisible();
  await expect(dialog.getByText("Choose a target folder")).toBeVisible();
  expect(await takeCalls(page, "git_clone_vault")).toEqual([]);
});

test("the folder choice takes the focus, Enter adds the chosen form", async ({ page }) => {
  await page.evaluate(() => {
    window.__demo!.answer("workspace_variable_choices", [
      { name: "Documents", template: "$Documents/Books", resolved: "/tmp/vaults" },
    ]);
    window.__demo!.answer("workspace_add_root", { name: "", roots: [] });
    window.__demoDialog = { open: "/tmp/vaults" };
  });
  await openPalette(page);
  await page.getByRole("combobox").fill(">Add folder to workspace");
  await page.getByRole("option", { name: /Add folder to workspace/ }).click();
  const dialog = page.getByRole("dialog", { name: "Add folder to workspace" });
  await expect(dialog.getByRole("radio", { name: /Absolute path/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await takeCalls(page);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect
    .poll(async () => (await takeCalls(page, "workspace_add_root")).at(-1)?.args?.["path"])
    .toBe("$Documents/Books");
});

test.describe("links in the editor (#459)", () => {
  test.beforeEach(async ({ page }) => {
    await ready(page);
  });

  test("a click on a wikilink of a drawn line opens the note", async ({ page }) => {
    await openNote(page, "Home.md");
    const editor = page.locator(".cm-content");
    await expect(editor).toContainText("Welcome to the demo vault");
    await editor.getByText("Ideas", { exact: true }).click();
    await expect(editor).toContainText("A graph of the notes");
  });

  test("a click on the link of the line being edited edits it", async ({ page }) => {
    await openNote(page, "Ideas.md");
    const editor = page.locator(".cm-content");
    await editor.getByText("See ").click();
    await page.keyboard.press("End");
    await editor.getByText("Projects/Nixe").click();
    await expect(editor).toContainText("A graph of the notes");
    await expect(editor).toContainText("[[Projects/Nixe]]");
  });

  test("Ctrl+click on a URL and a Markdown link of the edited block calls the opener", async ({
    page,
  }) => {
    await openNote(page, "Ideas.md");
    const editor = page.locator(".cm-content");
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("\nhttps://example.com/a\n[Fly](https://example.com/b)\n\nend");
    const opened = () =>
      page.evaluate(() => (window as unknown as { __demoOpened?: string[] }).__demoOpened ?? []);
    await editor.getByText("https://example.com/a").click({ modifiers: ["ControlOrMeta"] });
    await expect.poll(opened).toEqual(["https://example.com/a"]);
    await editor.getByText("Fly").click({ modifiers: ["ControlOrMeta"] });
    await expect.poll(opened).toEqual(["https://example.com/a", "https://example.com/b"]);
  });

  test("a plain click on a URL of a drawn line opens it in the system browser", async ({
    page,
  }) => {
    await openNote(page, "Ideas.md");
    const editor = page.locator(".cm-content");
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("\nhttps://example.com/a\n\nend");
    await editor.getByText("https://example.com/a").click();
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { __demoOpened?: string[] }).__demoOpened ?? []),
      )
      .toEqual(["https://example.com/a"]);
  });
});
