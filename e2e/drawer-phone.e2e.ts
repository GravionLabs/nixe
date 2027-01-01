// The phone drawer is one surface: the sheet has the color of its grouped lists and no padding beside the content,
// else both show as a dark frame around the vault, the sections and the footer.
import { test, expect } from "./fixtures";
import { ready } from "./steps";

test("the phone drawer has no frame around its content", async ({ page }) => {
  await ready(page);
  // The file tree `ready` waits for is only there before the window narrows to a phone.
  await page.setViewportSize({ width: 402, height: 874 });
  await page.locator("app-mobile-shell").waitFor();
  await page.getByRole("button", { name: "Menu" }).click();
  const drawer = page.locator("app-mobile-drawer");
  await expect(drawer.locator(".settings")).toBeVisible();

  const look = await drawer.evaluate((el) => {
    const sheet = el.closest(".hx-mobile-shell-drawer")!;
    const surface = (node: Element) => getComputedStyle(node).backgroundColor;
    return {
      sheet: surface(sheet.querySelector(".hx-dialog")!),
      lists: [...el.querySelectorAll("hx-grouped-list")].map(surface),
      gapLeft: el.getBoundingClientRect().left - sheet.getBoundingClientRect().left,
      gapRight: sheet.getBoundingClientRect().right - el.getBoundingClientRect().right,
    };
  });

  expect(look.lists).toEqual([look.sheet, look.sheet]);
  // The slide-in moves the sheet as a whole, so the gaps do not depend on it.
  expect(look.gapLeft).toBeLessThanOrEqual(1);
  expect(look.gapRight).toBeLessThanOrEqual(1);

  const footer = drawer.locator(".footer .hx-list-row");
  const boxes = await footer.evaluateAll((rows) => rows.map((r) => r.getBoundingClientRect()));
  expect(boxes.length).toBeGreaterThan(1);
  for (let i = 1; i < boxes.length; i++) {
    expect(boxes[i].top - boxes[i - 1].bottom, `gap above row ${i}`).toBeLessThanOrEqual(9);
  }
});
