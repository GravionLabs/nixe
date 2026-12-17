// Code blocks of the live preview (#1524): what needs a real layout.
import { test, expect } from "./fixtures";
import { openNote, ready } from "./steps";

test("a code block is drawn, copies, and is entered by keyboard and click", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await ready(page);
  await page.getByRole("treeitem", { name: "Projects" }).first().click();
  await openNote(page, "Nixe.md");
  const widget = page.locator(".cm-live-code-block");
  const source = page.locator(".cm-line.cm-live-code");

  await widget.hover();
  await widget.getByRole("button", { name: "Copy the source" }).click();
  await expect(widget.locator(".code-copy")).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "const answer: number = 42;\n",
  );
  await expect(source).toHaveCount(0);

  await widget.locator("code").click();
  await expect(source).toHaveText(["```ts", "const answer: number = 42;", "```"]);

  const below = page.locator(".cm-line", { hasText: "Back to" });
  await below.click();
  await expect(widget).toBeVisible();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(source).toHaveCount(3);

  // Down from the first paragraph: the table and the callout are jumped over, the code is entered.
  await page.locator(".cm-line", { hasText: "Nixe is a" }).click();
  await expect(widget).toBeVisible();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
  await expect(source).toHaveCount(3);
});
