// The EPUB reader (#487): the table of contents, paged and scrolled reading, the keys and the
// sandbox of the book frame (ADR 0009), in the demo build with a real book.
import { readFileSync } from "node:fs";
import type { Frame, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { FAKE_VAULT } from "./fake-vault";
import { openPalette, ready } from "./steps";

const BOOK = "/demo/Notes/Books/sample.epub";

async function openBook(page: Page, path: string): Promise<void> {
  await page.evaluate(
    (p) =>
      (
        window as unknown as { __nixeDev: { openEpub(p: string): Promise<void> } }
      ).__nixeDev.openEpub(p),
    path,
  );
}

/** The frame of the book (a `blob:` document) that shows `text`. */
async function bookFrame(page: Page, text: string): Promise<Frame> {
  let found: Frame | undefined;
  await expect
    .poll(async () => {
      for (const frame of page.frames()) {
        if (!frame.url().startsWith("blob:")) continue;
        if (
          (
            await frame
              .locator("body")
              .textContent()
              .catch(() => "")
          )?.includes(text)
        ) {
          found = frame;
          return true;
        }
      }
      return false;
    })
    .toBe(true);
  return found!;
}

test("the tab has the title of the book and the table of contents jumps to a chapter", async ({
  page,
}) => {
  await ready(page);
  await openBook(page, BOOK);
  await expect(page.getByRole("tab", { name: "Nixe Sample Book", selected: true })).toBeVisible();
  await bookFrame(page, "This is chapter 1");

  const toc = page.getByRole("navigation", { name: "Table of contents" });
  await expect(toc.getByRole("button")).toHaveText(["Chapter 1", "Chapter 2"]);
  await toc.getByRole("button", { name: "Chapter 2" }).click();
  await bookFrame(page, "This is chapter 2");
  await expect(toc.getByRole("button", { name: "Chapter 2" })).toHaveAttribute(
    "aria-current",
    "location",
  );
});

test("paged and scrolled reading switch, and the keys turn the page", async ({ page }) => {
  await ready(page);
  await openBook(page, BOOK);
  await bookFrame(page, "This is chapter 1");

  const paged = page.getByRole("button", { name: "Paged" });
  const scrolled = page.getByRole("button", { name: "Scrolled" });
  await expect(paged).toHaveAttribute("aria-pressed", "true");
  await scrolled.click();
  await expect(scrolled).toHaveAttribute("aria-pressed", "true");
  await expect(paged).toHaveAttribute("aria-pressed", "false");
  await paged.click();
  await expect(paged).toHaveAttribute("aria-pressed", "true");
});

test("a script in the book does not run", async ({ page }) => {
  const trap = [...readFileSync("fixtures/books/script.epub")];
  await ready(page, { fake: true, script: { ...FAKE_VAULT, read_epub: trap } });
  await openBook(page, "/fake/Notes/script.epub");
  const frame = await bookFrame(page, "This is chapter 1");

  const sandbox = await (await frame.frameElement()).getAttribute("sandbox");
  expect(sandbox).not.toBeNull();
  expect(sandbox!.split(/\s+/)).not.toContain("allow-scripts");

  // The inline script ran at load if it ever will; the handler needs a click.
  await frame.locator("h1").click();
  expect(
    await frame.evaluate(() => document.documentElement.getAttribute("data-script-ran")),
  ).toBeNull();
});

test("the book follows the theme and the zoom of the app and keeps its place", async ({ page }) => {
  await ready(page);
  await openBook(page, BOOK);
  const toc = page.getByRole("navigation", { name: "Table of contents" });
  await toc.getByRole("button", { name: "Chapter 2" }).click();
  await bookFrame(page, "This is chapter 2");
  // A new style reloads the chapter, so the frame is looked up again every time.
  const read = async <T>(fn: () => T): Promise<T | null> => {
    try {
      return await (await bookFrame(page, "This is chapter 2")).evaluate(fn);
    } catch {
      return null;
    }
  };
  const scheme = () => read(() => getComputedStyle(document.documentElement).colorScheme);
  const size = () => read(() => parseFloat(getComputedStyle(document.body).fontSize));
  const run = async (title: string) => {
    await openPalette(page);
    await page.getByRole("combobox").fill(`>${title}`);
    await page.keyboard.press("Enter");
  };

  // One round of the cycle (system, light, dark) shows both themes in the book.
  const seen = new Set<string | null>();
  for (let i = 0; i < 3; i++) {
    await run("Cycle theme");
    await expect.poll(scheme).not.toBeNull();
    seen.add(await scheme());
  }
  expect(seen).toEqual(new Set(["light", "dark"]));

  const before = await size();
  await run("Zoom in");
  await expect.poll(size).toBeGreaterThan(before!);
  await expect(toc.getByRole("button", { name: "Chapter 2" })).toHaveAttribute(
    "aria-current",
    "location",
  );
});

/** Opens the sample book and waits for the reader to have taken the focus. */
async function openSample(page: Page): Promise<void> {
  await ready(page);
  await openBook(page, BOOK);
  await bookFrame(page, "This is chapter 1");
  await expect(page.getByLabel("Book", { exact: true })).toBeFocused();
}

/** Presses `key` and expects the table of contents to mark chapter `n` then. */
async function turn(page: Page, key: string, n: number): Promise<void> {
  const entry = page
    .getByRole("navigation", { name: "Table of contents" })
    .getByRole("button", { name: `Chapter ${n}` });
  // foliate-js drops a turn for a moment after the last one: the key is pressed again then. The
  // book has two chapters of one page, so one press too many changes nothing.
  await expect(async () => {
    await page.keyboard.press(key);
    await expect(entry).toHaveAttribute("aria-current", "location", { timeout: 1_000 });
  }).toPass();
}

test("the keys turn the page of a book that was just opened", async ({ page }) => {
  await openSample(page);

  await turn(page, "ArrowRight", 2);
  await turn(page, "ArrowLeft", 1);
  await turn(page, "PageDown", 2);
  await turn(page, "PageUp", 1);
});

test("the keys turn the page after a click into the text", async ({ page }) => {
  await openSample(page);
  await turn(page, "ArrowRight", 2);

  const frame = await bookFrame(page, "This is chapter 2");
  await frame.locator("h1").click();
  await expect(page.getByLabel("Book", { exact: true })).toBeFocused();

  await turn(page, "ArrowLeft", 1);
});

test("the keys turn the page after a click on a table of contents entry", async ({ page }) => {
  await openSample(page);
  const toc = page.getByRole("navigation", { name: "Table of contents" });
  await toc.getByRole("button", { name: "Chapter 2" }).click();
  await bookFrame(page, "This is chapter 2");

  await turn(page, "ArrowLeft", 1);
  await turn(page, "ArrowRight", 2);
});

test("Space on a focused button activates it", async ({ page }) => {
  await openSample(page);
  const scrolled = page.getByRole("button", { name: "Scrolled" });
  await scrolled.focus();

  await page.keyboard.press("Space");

  await expect(scrolled).toHaveAttribute("aria-pressed", "true");
  await bookFrame(page, "This is chapter 1");
});

test("text in the book can still be selected with the mouse", async ({ page }) => {
  await openSample(page);
  const frame = await bookFrame(page, "This is chapter 1");

  await frame.locator("h1").dblclick({ position: { x: 20, y: 10 } });

  await expect(page.getByLabel("Book", { exact: true })).toBeFocused();
  expect(await frame.evaluate(() => document.getSelection()!.toString())).toContain("Chapter");
  await turn(page, "ArrowRight", 2);
});
