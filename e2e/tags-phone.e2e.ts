// The Tags section of the phone drawer (#2107) in the narrowest common window: the eight icons of the switch all
// fit, the tree has touch sizes, and a tap on a tag leads to its notes in the search of the drawer.
import { test, expect } from "./fixtures";
import { ready } from "./steps";

test("the phone drawer shows all sections at 360 px and searches a tapped tag", async ({
  page,
}) => {
  await ready(page);
  // The file tree `ready` waits for is only there before the window narrows to a phone.
  await page.setViewportSize({ width: 360, height: 800 });
  await page.locator("app-mobile-shell").waitFor();
  await page.getByRole("button", { name: "Menu" }).click();
  const drawer = page.locator("app-mobile-drawer");
  const sections = drawer.locator('[aria-label="Shown section"]').getByRole("button");
  // The demo vault is under Git, so it has every section.
  await expect(sections).toHaveCount(8);
  await expect(sections.nth(4)).toHaveAccessibleName("Tags");

  // A trial click fails for an icon that something covers; the measurement for one that is cut off. The
  // drawer slides in, so it is measured until it stands.
  for (const section of await sections.all()) await section.click({ trial: true });
  await expect
    .poll(() =>
      drawer.evaluate((el) => {
        const outer = el.getBoundingClientRect();
        return [...el.querySelectorAll('[aria-label="Shown section"] button')]
          .filter((button) => {
            const box = button.getBoundingClientRect();
            const icon = button.querySelector("svg")!.getBoundingClientRect();
            return (
              box.left < outer.left ||
              box.right > Math.min(outer.right, window.innerWidth) ||
              icon.left < box.left ||
              icon.right > box.right
            );
          })
          .map((button) => button.getAttribute("aria-label"));
      }),
    )
    .toEqual([]);

  await sections.nth(4).click();
  const tree = drawer.getByRole("tree", { name: "Tags" });
  const parent = tree
    .getByRole("treeitem")
    .filter({ has: page.getByRole("button", { name: /^Expand / }) })
    .first();
  const fold = parent.getByRole("button", { name: /^Expand / });
  const row = parent.locator("button.tag");
  const foldBox = (await fold.boundingBox())!;
  const rowBox = (await row.boundingBox())!;
  // The floor of the buttons and list rows of the phone layout, as in the other lists of the drawer.
  const touch = await page.evaluate(
    () => 2.75 * parseFloat(getComputedStyle(document.documentElement).fontSize),
  );
  expect(foldBox.width).toBeGreaterThanOrEqual(touch);
  expect(foldBox.height).toBeGreaterThanOrEqual(touch);
  expect(rowBox.height).toBeGreaterThanOrEqual(touch);
  // The fold button does not cover the name.
  const nameBox = (await row.locator(".hx-list-row-label").boundingBox())!;
  expect(nameBox.x).toBeGreaterThanOrEqual(foldBox.x + foldBox.width);
  // The menu button has touch size too and covers neither the number nor the name.
  const moreBox = (await parent.getByRole("button", { name: /^Actions for tag / }).boundingBox())!;
  const totalBox = (await row.locator(".total").boundingBox())!;
  expect(moreBox.width).toBeGreaterThanOrEqual(touch);
  expect(moreBox.height).toBeGreaterThanOrEqual(touch);
  expect(totalBox.x + totalBox.width).toBeLessThanOrEqual(moreBox.x);
  const filter = drawer.getByRole("searchbox", { name: "Filter tags by name" });
  expect(
    await filter.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
  ).toBeGreaterThanOrEqual(16);

  // A finger that rests on the row opens the menu; the lift does not search.
  const at = { clientX: rowBox.x + rowBox.width / 2, clientY: rowBox.y + rowBox.height / 2 };
  const finger = { ...at, pointerType: "touch", isPrimary: true, bubbles: true };
  await row.dispatchEvent("pointerdown", finger);
  await expect(page.getByRole("menuitem", { name: "Rename…" })).toBeVisible();
  await row.dispatchEvent("pointerup", finger);
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  const dialog = page.getByRole("dialog", { name: "Rename tag" });
  await expect(dialog.getByRole("textbox", { name: "New name" })).toBeFocused();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  await row.click();
  await expect(drawer.getByRole("searchbox", { name: "Search the vault" })).toHaveValue(
    /^tag:#\S+$/,
  );
  await expect(drawer.getByRole("group", { name: "Results" })).toBeVisible();
  await expect(drawer).toBeVisible();
});
