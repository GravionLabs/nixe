// The command palette scrolls its list alone (#1881): the field and the key hints stay in place and
// the selected row stays in view.
import { test, expect } from "./fixtures";
import { openPalette, ready } from "./steps";

for (const height of [800, 500]) {
  test(`the palette scrolls only its list in a window ${height}px high`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height });
    await ready(page);
    await openPalette(page);
    const field = page.getByRole("combobox");
    // The box that scrolls; the listbox inside it grows with its rows.
    const list = page.locator(".hx-command-palette .hx-quick-pick-scroll");
    const hints = page.locator(".hx-command-palette-mode-hints");
    const scrollTop = () => list.evaluate((el) => el.scrollTop);
    // The selected row lies in the list, below the heading that sticks to its top.
    const selectedInView = () =>
      list.evaluate((el) => {
        const row = el.querySelector("[aria-selected=true]")!.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        const heading =
          el.querySelector(".hx-quick-pick-heading")?.getBoundingClientRect().height ?? 0;
        const top = el.scrollTop === 0 ? box.top : box.top + heading;
        return row.top >= top - 1 && row.bottom <= box.bottom + 1;
      });
    const before = { field: await field.boundingBox(), hints: await hints.boundingBox() };
    const dialog = (await page.getByRole("dialog").boundingBox())!;
    expect(dialog.height).toBeLessThanOrEqual(height * 0.62);

    await list.hover();
    await page.mouse.wheel(0, 600);
    await expect.poll(scrollTop).toBeGreaterThan(0);
    expect(await field.boundingBox()).toEqual(before.field);
    expect(await hints.boundingBox()).toEqual(before.hints);
    // The heading of the group in view sticks to the top of the list.
    expect(
      await list.evaluate((el) => {
        const top = el.getBoundingClientRect().top;
        return [...el.querySelectorAll(".hx-quick-pick-heading")].some(
          (group) => Math.abs(group.getBoundingClientRect().top - top) < 1,
        );
      }),
    ).toBe(true);

    await page.mouse.wheel(0, -600);
    for (let i = 0; i < 30; i++) await field.press("ArrowDown");
    await expect.poll(selectedInView).toBe(true);
    expect(await field.boundingBox()).toEqual(before.field);
    for (let i = 0; i < 20; i++) await field.press("ArrowUp");
    await expect.poll(selectedInView).toBe(true);

    // Wrapping around: from the first row to the last one and back.
    for (let i = 0; i < 11; i++) await field.press("ArrowUp");
    await expect.poll(selectedInView).toBe(true);
    await expect(list.getByRole("option").last()).toHaveAttribute("aria-selected", "true");
    await field.press("ArrowDown");
    await expect.poll(scrollTop).toBe(0);

    await list.hover();
    await page.mouse.wheel(0, 600);
    await expect.poll(scrollTop).toBeGreaterThan(0);
    await field.fill(">o");
    await expect.poll(scrollTop).toBe(0);
    expect((await page.getByRole("dialog").boundingBox())!.y).toBe(dialog.y);
  });
}

test("a command is found without a prefix and runs with Enter", async ({ page }) => {
  await ready(page);
  await openPalette(page);
  const field = page.getByRole("combobox");
  await field.fill("");
  await field.pressSequentially("split right");
  await field.press("Enter");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("tablist")).toHaveCount(2);
});

test("the first match is selected, also before Create note, and the field keeps the focus", async ({
  page,
}) => {
  await ready(page);
  await openPalette(page);
  const field = page.getByRole("combobox");
  const selected = page.locator('[role="option"][aria-selected="true"]');
  await field.fill("split right");
  await expect(page.getByRole("option").first()).toContainText("Create");
  await expect(selected).toContainText(/Split.*right/);
  await field.press("ArrowUp");
  await expect(selected).toContainText("Create");
  await expect(field).toBeFocused();
});

test("on a phone the palette ends above the room of the keyboard", async ({ page }) => {
  await ready(page);
  await page.setViewportSize({ width: 390, height: 740 });
  await openPalette(page);
  const dialog = (await page.getByRole("dialog").boundingBox())!;
  expect(dialog.y + dialog.height).toBeLessThanOrEqual(740 - 100);
});
