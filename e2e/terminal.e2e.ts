// Hiding and showing the terminal panel (#674): its hide button, the status bar and the toolbar.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openNote, openPalette, ready, takeCalls } from "./steps";

const toggle = (page: Page) => page.getByRole("button", { name: "Toggle terminal" });
const show = (page: Page) => page.getByRole("button", { name: "Show the terminal" });
const hide = (page: Page) => page.getByRole("button", { name: "Hide terminal" });

test("the terminal has no toolbar buttons while it is not enabled, the status bar shows it", async ({
  page,
}) => {
  await ready(page);
  await expect(page.getByRole("button", { name: "Toggle properties in document" })).toBeVisible();
  await expect(toggle(page)).toHaveCount(0);
  await expect(show(page)).toBeVisible();
  await expect(hide(page)).toHaveCount(0);
});

test("the panel is hidden and shown with its buttons, and the session lives on", async ({
  page,
}) => {
  await ready(page);
  // The first use asks to enable the terminal; the demo dialog says yes.
  await page.evaluate(() => (window.__demoDialog = { ask: true }));
  await page.keyboard.press("ControlOrMeta+`");
  const screen = page.getByRole("tabpanel", { name: "Terminal 1" });
  await expect(screen).toBeVisible();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
  await expect(show(page)).toHaveCount(0);
  await expect.poll(async () => (await takeCalls(page, "terminal_attach")).length).toBe(1);

  await hide(page).click();
  await expect(screen).toBeHidden();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");

  await expect(show(page)).toHaveAttribute("aria-keyshortcuts", /^(Control|Meta)\+`$/);
  await show(page).click();
  await expect(screen).toBeVisible();
  await expect(show(page)).toHaveCount(0);

  await toggle(page).click();
  await expect(screen).toBeHidden();
  await toggle(page).click();
  await expect(screen).toBeVisible();

  const calls = (await takeCalls(page)).map((c) => c.command);
  expect(calls).not.toContain("terminal_open");
  expect(calls).not.toContain("terminal_close");
});

// The focus follows the panel (#1835): into the shown terminal, back to the note when it goes.
const written = async (page: Page) =>
  (await takeCalls(page, "terminal_write")).map((c) => c.args?.["data"]).join("");

async function openTerminal(page: Page) {
  await ready(page);
  await openNote(page, "Home.md");
  await page.evaluate(() => (window.__demoDialog = { ask: true }));
  const note = page.locator(".cm-content");
  await note.click();
  await page.keyboard.press("ControlOrMeta+`");
  const input = page.getByRole("tabpanel", { name: "Terminal 1" }).getByRole("textbox");
  await expect(input).toBeFocused();
  return { note, input };
}

for (const way of ["shortcut", "palette"] as const) {
  test(`a terminal shown again by ${way} takes the typed text, not the note`, async ({ page }) => {
    const { note, input } = await openTerminal(page);
    await page.keyboard.press("ControlOrMeta+`");
    await expect(input).toBeHidden();
    await note.click();
    const before = await note.innerText();
    await takeCalls(page);
    if (way === "shortcut") await page.keyboard.press("ControlOrMeta+`");
    else {
      await openPalette(page);
      await page.getByRole("combobox").fill(">Toggle terminal");
      await page.getByRole("option", { name: /Toggle terminal/ }).click();
    }
    await expect(input).toBeFocused();
    await page.keyboard.type("ls");
    await expect.poll(() => written(page)).toBe("ls");
    expect(await note.innerText()).toBe(before);
  });
}

test("hiding the panel and closing the last tab give the focus back to the note", async ({
  page,
}) => {
  const { note, input } = await openTerminal(page);
  await page.keyboard.press("ControlOrMeta+`");
  await expect(note).toBeFocused();

  await page.keyboard.press("ControlOrMeta+`");
  await expect(input).toBeFocused();
  await hide(page).click();
  await expect(note).toBeFocused();

  await show(page).click();
  await expect(input).toBeFocused();
  await page.getByRole("button", { name: "Close Terminal 1" }).click();
  await expect(note).toBeFocused();
});

for (const run of ["click", "Enter"] as const) {
  test(`hiding the panel by a palette command (${run}) gives the focus back to the note`, async ({
    page,
  }) => {
    const { note, input } = await openTerminal(page);
    await page.getByRole("tab", { name: "Terminal 1" }).focus();
    await openPalette(page);
    await page.getByRole("combobox").fill(">Toggle terminal");
    const option = page.getByRole("option", { name: /Toggle terminal/ });
    if (run === "click") await option.click();
    else {
      await expect(option).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Enter");
    }
    await expect(input).toBeHidden();
    await expect(note).toBeFocused();
  });
}

test("hiding the panel leaves a focus outside it where it is", async ({ page }) => {
  const { input } = await openTerminal(page);
  const file = page.getByRole("treeitem").first();
  await file.focus();
  await page.keyboard.press("ControlOrMeta+`");
  await expect(input).toBeHidden();
  await expect(file).toBeFocused();
});

// The tab pattern (#1868).
test("the tabs are one tab stop, move by keys and close with Delete", async ({ page }) => {
  const { note, input } = await openTerminal(page);
  await page.getByRole("button", { name: "New terminal" }).click();
  const tab = (n: number) => page.getByRole("tab", { name: `Terminal ${n}` });
  const second = page.getByRole("tabpanel", { name: "Terminal 2" }).getByRole("textbox");
  await expect(second).toBeFocused();

  const { violations } = await new AxeBuilder({ page })
    .include("app-terminal-panel")
    .withRules(["aria-required-children", "nested-interactive", "aria-valid-attr-value"])
    .analyze();
  expect(violations).toEqual([]);

  await tab(2).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(tab(1)).toBeFocused();
  await expect(tab(1)).toHaveAttribute("aria-selected", "true");
  await expect(input).toBeVisible();
  await page.keyboard.press("End");
  await expect(tab(2)).toBeFocused();
  await page.keyboard.press("Home");
  await expect(tab(1)).toHaveAttribute("tabindex", "0");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Close Terminal 1" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(tab(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(input).toBeFocused();

  // In the terminal the keys go to the shell.
  await takeCalls(page);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => written(page)).toBe("\u001b[D");

  await tab(1).focus();
  await page.keyboard.press("Delete");
  await expect(tab(2)).toBeFocused();
  await page.getByRole("button", { name: "Close Terminal 2" }).press("Enter");
  await expect(note).toBeFocused();
});
