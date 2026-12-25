// Filing a note from the phone (#1944): the long-press menu of a tree entry opens the folder chooser.
import { test, expect } from "./fixtures";
import { ready, takeCalls } from "./steps";

test("moves a note from its long-press menu in the phone layout", async ({ page }) => {
  await ready(page);
  // The file tree `ready` waits for is only there before the window narrows to a phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("app-mobile-shell").waitFor();
  await page.getByRole("button", { name: "Menu" }).click();
  const drawer = page.locator("app-mobile-drawer");
  const row = (name: string) => drawer.getByRole("treeitem").filter({ hasText: name });

  const touch = { pointerType: "touch", isPrimary: true, bubbles: true };
  await row("Home").dispatchEvent("pointerdown", touch);
  const entry = page.getByRole("menuitem", { name: "Move to…" });
  await expect(entry).toBeVisible();
  await row("Home").dispatchEvent("pointerup", touch);
  await takeCalls(page);
  await entry.click();

  const chooser = page.getByRole("combobox", { name: "Move Home.md to…" });
  await chooser.fill("Projects");
  await page.getByRole("option", { name: "Projects", exact: true }).click();

  await expect
    .poll(async () => (await takeCalls(page, "rename_path")).map((call) => call.args?.["to"]))
    .toEqual([expect.stringMatching(/\/Projects\/Home\.md$/)]);
});
