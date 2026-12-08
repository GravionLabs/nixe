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
