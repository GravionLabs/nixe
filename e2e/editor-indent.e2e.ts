// Tab in a list of the editor (#1971): it indents the item, and Escape, then Tab leaves the editor.
import { test, expect } from "./fixtures";
import { openNote, ready } from "./steps";

const MOD = process.platform === "darwin" ? "Meta" : "Control";

test("Tab indents a list item and Escape, Tab leaves the editor (#1971)", async ({ page }) => {
  await ready(page);
  await openNote(page, "Home.md");
  await page.keyboard.press(`${MOD}+e`);
  const content = page.locator(".cm-content");
  await content.click();
  await page.keyboard.press(`${MOD}+a`);
  await page.keyboard.type("- one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  const two = content.locator(".cm-line").nth(1);

  await page.keyboard.press("Tab");
  await expect(two).toHaveText("  - two", { useInnerText: true });
  await expect(content).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(two).toHaveText("- two");

  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  await expect(content).not.toBeFocused();
  await expect(two).toHaveText("- two");
});
