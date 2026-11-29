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

  await page.getByLabel("Book", { exact: true }).focus();
  await page.keyboard.press("PageDown");
  await bookFrame(page, "This is chapter 2");
  await page.keyboard.press("PageUp");
  await bookFrame(page, "This is chapter 1");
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

test("a custom theme and the accent color reach the open book, which keeps its place", async ({
  page,
}) => {
  await ready(page);
  await openBook(page, BOOK);
  const toc = page.getByRole("navigation", { name: "Table of contents" });
  await bookFrame(page, "This is chapter 1");
  await toc.getByRole("button", { name: "Chapter 2" }).click();
  const frame = await bookFrame(page, "This is chapter 2");
  const colors = () =>
    frame.evaluate(() => {
      const link = document.body.appendChild(document.createElement("a"));
      link.href = "#";
      const result = {
        background: getComputedStyle(document.documentElement).backgroundColor,
        link: getComputedStyle(link).color,
        selection: getComputedStyle(document.body, "::selection").backgroundColor,
      };
      link.remove();
      return result;
    });

  // Without a theme: the background of the app and its notes, in the light and the dark project.
  const app = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await expect.poll(async () => (await colors()).background).toBe(app);

  // As `AppearanceService` applies a theme and then the accent color of the settings.
  await page.evaluate(() => {
    const style = document.head.appendChild(document.createElement("style"));
    style.textContent =
      ":root, :root.app-dark { --h-content-background: #102030; --nixe-accent: #ff8800; --nixe-selection-background: #305070; }";
  });

  await expect.poll(colors).toEqual({
    background: "rgb(16, 32, 48)",
    link: "rgb(255, 136, 0)",
    selection: "rgb(48, 80, 112)",
  });
  await expect(toc.getByRole("button", { name: "Chapter 2" })).toHaveAttribute(
    "aria-current",
    "location",
  );
  // The margin around the chapter frame is painted by foliate-js, outside of the frame.
  const stage = (await page.locator("app-epub .stage").boundingBox())!;
  await expect
    .poll(async () => {
      const png = await page.screenshot({
        clip: { x: stage.x + 4, y: stage.y + 4, width: 1, height: 1 },
      });
      return page.evaluate(async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const context = new OffscreenCanvas(1, 1).getContext("2d")!;
        context.drawImage(image, 0, 0);
        return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3));
      }, png.toString("base64"));
    })
    .toEqual([16, 32, 48]);
});

test("the text of the book has the text color of the theme, its pictures keep theirs", async ({
  page,
}) => {
  const colors = [...readFileSync("fixtures/books/colors.epub")];
  await ready(page, { fake: true, script: { ...FAKE_VAULT, read_epub: colors } });
  await openBook(page, "/fake/Notes/colors.epub");
  const frame = await bookFrame(page, "colored words");

  // The theme colors of the app, in the light and the dark project.
  const theme = await page.evaluate(() => {
    // A new element per color: a transition would report the color before a change.
    const color = (token: string) => {
      const probe = document.querySelector("app-epub")!.appendChild(document.createElement("span"));
      probe.style.color = `var(${token})`;
      const result = getComputedStyle(probe).color;
      probe.remove();
      return result;
    };
    return { text: color("--h-text-color"), link: color("--nixe-link-color") };
  });
  const style = (selector: string, property: string, pseudo?: string) =>
    frame.evaluate(
      ([s, p, e]) => getComputedStyle(document.querySelector(s!)!, e).getPropertyValue(p!),
      [selector, property, pseudo] as const,
    );

  await expect.poll(() => style("span.word", "color")).toBe(theme.text);
  for (const selector of ["body", "h1", "p.tinted", "#inline", "p[style]", "em", "td"])
    expect(await style(selector, "color"), selector).toBe(theme.text);
  expect(await style("p.tinted", "color", "::first-letter")).toBe(theme.text);
  expect(await style("a", "color")).toBe(theme.link);
  for (const selector of ["span.word", "#inline"])
    expect(await style(selector, "background-color"), selector).toBe("rgba(0, 0, 0, 0)");

  // The fonts and weights of the book stay.
  expect(await style("h1", "font-family")).toBe("serif");
  expect(await style("#inline", "font-weight")).toBe("700");

  // Table cells, background images, images and SVG keep their colors.
  expect(await style("td", "background-color")).toBe("rgb(204, 255, 204)");
  expect(await style(".paper", "color")).toBe("rgb(51, 17, 0)");
  expect(await style(".paper", "background-image")).toContain("linear-gradient");
  expect(await style("svg", "color")).toBe("rgb(18, 52, 86)");
  expect(await style("svg text", "fill")).toBe("rgb(18, 52, 86)");
  expect(await style("svg rect", "fill")).toBe("rgb(200, 30, 90)");
  expect(await style("img", "filter")).toBe("none");
  expect(
    await frame.evaluate(() => {
      const image = document.querySelector("img")!;
      const context = new OffscreenCanvas(1, 1).getContext("2d")!;
      context.drawImage(image, 0, 0, 1, 1);
      return Array.from(context.getImageData(0, 0, 1, 1).data);
    }),
  ).toEqual([200, 30, 90, 255]);
});
