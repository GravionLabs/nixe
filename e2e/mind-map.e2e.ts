// *Save as note* of a mind map (#1235): the note it writes renders its diagram.
import { test, expect } from "./fixtures";
import { ready } from "./steps";

test("a mind map is saved as a note whose diagram renders", async ({ page }) => {
  await ready(page);
  await page.getByRole("treeitem", { name: "Home.md" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Create mind map" }).click();
  await expect(page.getByRole("tree", { name: "Mind map" })).toBeVisible();
  await page.getByRole("button", { name: "Save as note" }).click();

  await expect(page.getByRole("tab", { name: /Home mind map/ })).toBeVisible();
  await page.getByRole("button", { name: "Reading", exact: true }).click();
  await expect(page.locator(".mermaid-diagram svg")).toBeVisible();
  await expect(page.locator(".mermaid-error")).toHaveCount(0);
});
