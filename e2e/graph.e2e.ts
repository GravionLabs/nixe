// The Graph tab (#1227): it opens from the activity bar and draws the demo vault, or says that the
// browser has no WebGL.
import { test, expect } from "./fixtures";
import { ready } from "./steps";

test("the activity bar opens one Graph tab with a drawing", async ({ page }) => {
  await ready(page);
  const entry = page.getByRole("button", { name: "Graph", exact: true });
  await entry.click();

  const canvas = page.getByRole("img", { name: "Graph of the notes and their links" });
  const noWebGl = page.getByText("The graph needs WebGL");
  await expect(canvas.or(noWebGl).first()).toBeVisible();

  const space = page.getByRole("button", { name: "3D", exact: true });
  await space.click();
  await expect(space).toHaveAttribute("aria-pressed", "true");

  await entry.click();
  await expect(page.getByRole("tab", { name: "Graph" })).toHaveCount(1);
});

// #1521: the select fixes of Helix 23.11.1, as the filter panel uses them.
test.describe("the selects of the filter panel", () => {
  test.beforeEach(async ({ page }) => {
    await ready(page);
    await page.getByRole("button", { name: "Graph", exact: true }).click();
    const toggle = page.getByRole("button", { name: "Filters", exact: true });
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  });

  for (const field of ["folder-filter", "tag-filter"]) {
    test(`one click selects an option of ${field} and closes it`, async ({ page }) => {
      const select = page.locator(`.filters .${field} hx-select`);
      const trigger = select.getByRole("combobox");
      await trigger.click();
      const option = page.locator(".hx-select-panel").getByRole("option").nth(1);
      const label = (await option.innerText()).trim();
      await option.click();

      await expect(page.locator(".hx-select-panel")).toHaveCount(0);
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      await expect(select.locator(".hx-select-label")).toHaveText(label);
    });
  }

  test("one click hides a folder, and the clear button leaves the chevron free", async ({
    page,
  }) => {
    const select = page.locator(".filters .hidden-filter hx-multi-select");
    await select.getByRole("combobox").click();
    const options = page.locator(".hx-multi-select-panel").getByRole("option");
    await expect(options.first()).toBeVisible();
    await expect(options.locator(".hx-multi-select-check")).toHaveCount(await options.count());
    await options.first().click();
    await expect(options.first()).toHaveAttribute("aria-selected", "true");

    const clear = select.locator(".hx-multi-select-clear");
    await expect(clear).toBeVisible();
    const cross = (await clear.boundingBox())!;
    const chevron = (await select.locator(".hx-multi-select-chevron").boundingBox())!;
    expect(cross.x + cross.width <= chevron.x || chevron.x + chevron.width <= cross.x).toBe(true);
  });
});
