// The Tags view on the demo vault: unfold a nested tag and click it, which searches its notes (#2105).
import { test, expect } from "./fixtures";
import { ready } from "./steps";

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
  await nested.getByRole("button").last().click();
  await expect(page.getByRole("searchbox", { name: "Search the vault" })).toHaveValue(
    /^tag:#\S+\/\S+$/,
  );
  await expect(page.getByRole("group", { name: "Results" })).toBeVisible();
});
