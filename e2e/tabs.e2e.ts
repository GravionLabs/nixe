// Closing several tabs from the tab menu (#845), on the scripted fake vault.
import { test, expect } from "./fixtures";
import { FAKE_NOTE, FAKE_TEXT, FAKE_VAULT } from "./fake-vault";
import { openNote, ready, takeCalls, type Call } from "./steps";

test("Close others writes the typed text of the tab it closes", async ({ page }) => {
  await ready(page, { fake: true, script: FAKE_VAULT });
  await openNote(page, "Home.md");
  await page.getByRole("button", { name: "New tab" }).click();
  const tabs = page.getByRole("tablist", { name: "Open tabs" }).getByRole("tab");
  await tabs.filter({ hasText: "Home" }).click();
  const editor = page.locator(".cm-content");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await takeCalls(page);
  await page.keyboard.type("Kept text.");
  // The menu of the other tab: choosing it closes the tab that is being edited.
  await tabs.filter({ hasText: "New tab" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Close others" }).click();
  // One empty tab is left, which shows the start page without a tab bar.
  await expect(tabs).toHaveCount(0);
  // A checked write: it goes through only over the text the editor was built from (#1666).
  const writes: Call[] = [];
  await expect
    .poll(async () => {
      writes.push(...(await takeCalls(page, "replace_text_file")));
      return writes.at(-1)?.args;
    })
    .toEqual({
      path: FAKE_NOTE,
      expected: expect.any(String),
      content: expect.stringContaining("Kept text."),
    });
  expect(writes[0]!.args!["expected"]).toBe(FAKE_TEXT);
});
