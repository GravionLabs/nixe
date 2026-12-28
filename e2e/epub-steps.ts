// Opening a book of the EPUB reader and finding its frame.
import type { Frame, Page } from "@playwright/test";
import { expect } from "./fixtures";

export const BOOK = "/demo/Notes/Books/sample.epub";

export async function openBook(page: Page, path: string): Promise<void> {
  await page.evaluate(
    (p) =>
      (
        window as unknown as { __nixeDev: { openEpub(p: string): Promise<void> } }
      ).__nixeDev.openEpub(p),
    path,
  );
}

/** The frame of the book (a `blob:` document) that shows `text`. */
export async function bookFrame(page: Page, text: string): Promise<Frame> {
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
