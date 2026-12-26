// The EPUB reader (#487): the table of contents, paged and scrolled reading, the keys and the
// sandbox of the book frame (ADR 0009), in the demo build with a real book.
import { readFileSync } from "node:fs";
import type { Frame, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { FAKE_VAULT } from "./fake-vault";
import { openPalette, ready, takeCalls } from "./steps";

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

test("paged and scrolled reading switch", async ({ page }) => {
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
  await bookFrame(page, "This is chapter 1");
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

test("the edges of the page and the keyboard turn it, and the progress line follows", async ({
  page,
}) => {
  await openSample(page);
  const line = page.locator("app-epub .progress");
  await expect(line).toContainText("Chapter 1");
  await expect(line).toContainText("%");
  const start = await line.textContent();
  const previous = page.getByRole("button", { name: "Previous page" });
  const next = page.getByRole("button", { name: "Next page" });

  // The zones lie over the edges of the stage.
  const stage = (await page.locator("app-epub .stage").boundingBox())!;
  const left = (await previous.boundingBox())!;
  const right = (await next.boundingBox())!;
  expect(left.x).toBeCloseTo(stage.x, 0);
  expect(right.x + right.width).toBeCloseTo(stage.x + stage.width, 0);
  expect(left.height).toBeCloseTo(stage.height, 0);
  await expect(next.locator("svg")).toHaveCSS("opacity", "0");
  await next.hover();
  await expect(next.locator("svg")).toHaveCSS("opacity", "1");
  await expect(next).toHaveCSS("cursor", "pointer");

  // foliate-js drops a turn for a moment after the last one: the click is made again then.
  const expectChapter = async (turnPage: () => Promise<void>, n: number) =>
    expect(async () => {
      await turnPage();
      await expect(line).toContainText(`Chapter ${n}`, { timeout: 1_000 });
    }).toPass();
  await expectChapter(() => next.click(), 2);
  expect(await line.textContent()).not.toBe(start);
  await expectChapter(() => previous.click(), 1);
  await expectChapter(() => next.press("Enter"), 2);
  await expectChapter(() => previous.press("Space"), 1);

  await page.getByRole("button", { name: "Scrolled" }).click();
  await expect(next).toHaveCount(0);
  await expect(previous).toHaveCount(0);
  await expect(line).toContainText("%");
});

test("the zones do not cover the text of the book", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await openLong(page);
  await expect(async () => {
    const zone = (await page.getByRole("button", { name: "Next page" }).boundingBox())!;
    const found = await columns(page);
    expect(found.length).toBeGreaterThan(0);
    for (const column of found) {
      expect(column.left).toBeGreaterThanOrEqual(zone.width);
      expect(column.right).toBeLessThanOrEqual(column.stage - zone.width);
    }
  }).toPass();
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

/** The left edges of the paragraphs in view, in px of the stage: one for every column in use. */
async function columns(page: Page): Promise<{ left: number; right: number; stage: number }[]> {
  const stage = (await page.locator("app-epub .stage").boundingBox())!;
  const found = new Map<number, { left: number; right: number; stage: number }>();
  for (const frame of page.frames()) {
    if (!frame.url().startsWith("blob:")) continue;
    const element = await frame.frameElement();
    // The frame is as wide as the chapter and moves under the stage; its box is where it is now.
    const box = await element.boundingBox();
    if (!box) continue;
    const rects = await frame
      .locator("p")
      .evaluateAll((all) =>
        all.flatMap((p) => Array.from(p.getClientRects(), (r) => [r.left, r.right])),
      );
    for (const [l, r] of rects) {
      const left = Math.round(box.x - stage.x + l!);
      const right = Math.round(box.x - stage.x + r!);
      if (left >= 0 && right <= stage.width)
        found.set(left, { left, right, stage: Math.round(stage.width) });
    }
  }
  return [...found.values()].sort((a, b) => a.left - b.left);
}

/** Opens the book with chapters of many pages. */
async function openLong(page: Page): Promise<void> {
  const long = [...readFileSync("fixtures/books/long.epub")];
  await ready(page, { fake: true, script: { ...FAKE_VAULT, read_epub: long } });
  await openBook(page, "/fake/Notes/long.epub");
  await bookFrame(page, "Paragraph 1 of chapter 1");
}

/** Expects `count` columns of at most the line width, centered in the stage. */
async function expectColumns(page: Page, count: number): Promise<void> {
  await expect(async () => {
    const found = await columns(page);
    expect(found).toHaveLength(count);
    const first = found[0]!;
    const last = found.at(-1)!;
    for (const column of found) expect(column.right - column.left).toBeLessThanOrEqual(720);
    expect(Math.abs(first.left - (first.stage - last.right))).toBeLessThanOrEqual(8);
  }).toPass();
}

test("paged reading has two columns on a wide stage and one on a narrow one", async ({ page }) => {
  await page.setViewportSize({ width: 1700, height: 900 });
  await openLong(page);
  await expectColumns(page, 2);
  // The columns use the stage: the space beside them is not a half of it.
  const [first] = await columns(page);
  expect(first!.left).toBeLessThan(first!.stage / 5);

  await page.setViewportSize({ width: 1000, height: 800 });
  await expectColumns(page, 1);
});

test("scrolled reading has one centered column of at most the line width", async ({ page }) => {
  await page.setViewportSize({ width: 1700, height: 900 });
  await openLong(page);
  await page.getByRole("button", { name: "Scrolled" }).click();
  await expectColumns(page, 1);

  await page.setViewportSize({ width: 1000, height: 800 });
  await expectColumns(page, 1);
});

/** Goes to a place in the middle of the chapter, as a jump of the reader does. */
async function goToParagraph(page: Page, number: number): Promise<void> {
  await page.evaluate(async (index) => {
    const view = document.querySelector("foliate-view") as unknown as {
      renderer: {
        getContents(): { doc: Document }[];
        scrollToAnchor(range: Range): Promise<void>;
      };
    };
    const doc = view.renderer.getContents()[0]!.doc;
    const range = doc.createRange();
    range.selectNodeContents(doc.querySelectorAll("p")[index]!);
    await view.renderer.scrollToAnchor(range);
  }, number - 1);
}

for (const mode of ["Paged", "Scrolled"]) {
  test(`a new window size keeps the reading position (${mode})`, async ({ page }) => {
    await page.setViewportSize({ width: 1700, height: 900 });
    await openLong(page);
    await page.getByRole("button", { name: mode }).click();
    await expectColumns(page, mode === "Paged" ? 2 : 1);
    await goToParagraph(page, 30);
    const inView = () => visible(page, "Paragraph 30 of chapter 1:");
    await expect.poll(inView).toBe(true);

    for (const size of [
      { width: 1000, height: 700 },
      { width: 1500, height: 800 },
      { width: 1700, height: 900 },
    ]) {
      await page.setViewportSize(size);
      await expectColumns(page, mode === "Paged" && size.width > 1000 ? 2 : 1);
      await expect.poll(inView).toBe(true);
    }
  });
}

/** Whether the paragraph that starts with `text` begins inside the stage. */
async function visible(page: Page, text: string): Promise<boolean> {
  const stage = (await page.locator("app-epub .stage").boundingBox())!;
  const frame = await bookFrame(page, text);
  const box = await frame.locator("p", { hasText: text }).boundingBox();
  if (!box) return false;
  return (
    box.x >= stage.x &&
    box.x < stage.x + stage.width &&
    box.y >= stage.y &&
    box.y < stage.y + stage.height
  );
}

test("nothing of the book shows outside of the stage", async ({ page }) => {
  await openLong(page);
  // The chapter frame is wider than the stage in paged mode: only the stage may show and hit it.
  const stage = page.locator("app-epub .stage");
  await expect(stage).toHaveCSS("overflow", "hidden");
  await expect(stage).toHaveCSS("contain", "strict");
  const outside = await stage.evaluate((el) => {
    const { left, right, top, height } = el.getBoundingClientRect();
    const y = top + height / 2;
    return [left - 2, right + 2].map((x) => el.contains(document.elementFromPoint(x, y)));
  });
  expect(outside).toEqual([false, false]);
});

for (const mode of ["Paged", "Scrolled"]) {
  test(`resizing and hiding the table of contents keeps the reading position (${mode})`, async ({
    page,
  }) => {
    await openLong(page);
    await page.getByRole("button", { name: mode }).click();
    await goToParagraph(page, 30);
    const inView = () => visible(page, "Paragraph 30 of chapter 1:");
    await expect.poll(inView).toBe(true);
    const toc = page.getByRole("navigation", { name: "Table of contents" });
    const width = async () => (await toc.boundingBox())!.width;

    const edge = page.getByRole("separator", { name: "Resize table of contents" });
    const box = (await edge.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 100);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 80, box.y + 100, { steps: 4 });
    await page.mouse.up();
    await expect.poll(width).toBe(300);
    await expect.poll(inView).toBe(true);

    const toggle = page.getByRole("button", { name: "Table of contents", exact: true });
    const book = page.getByLabel("Book", { exact: true });
    const before = (await book.boundingBox())!.width;
    await toggle.click();
    await expect(toc).toHaveCount(0);
    await expect.poll(async () => (await book.boundingBox())!.width).toBeGreaterThan(before + 300);
    await expect.poll(inView).toBe(true);

    await toggle.click();
    await expect.poll(width).toBe(300);
    await expect.poll(inView).toBe(true);
  });
}

/** The pixels of the stage in the test color of highlights (pure green over the page). */
async function highlightPixels(page: Page): Promise<number> {
  const png = await page.locator("app-epub .stage").screenshot();
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
      if (g - r > 40 && g - b > 40) count++;
    }
    return count;
  }, png.toString("base64"));
}

test("a passage is highlighted with the shortcut, drawn again after reopening and removed", async ({
  page,
}) => {
  await openSample(page);
  await page.evaluate(() => {
    const style = document.head.appendChild(document.createElement("style"));
    style.textContent = ":root, :root.app-dark { --nixe-highlight-color: #00ff00; }";
  });
  const shortcut = `${process.platform === "darwin" ? "Meta" : "Control"}+Shift+H`;

  // Without a selection nothing is written.
  await page.keyboard.press(shortcut);
  await expect(page.getByText("Select a passage of the book first")).toBeVisible();
  expect(await takeCalls(page, "highlight_add")).toEqual([]);

  let frame = await bookFrame(page, "This is chapter 1");
  await frame.locator("h1").dblclick({ position: { x: 20, y: 10 } });
  expect(await highlightPixels(page)).toBe(0);
  await page.keyboard.press(shortcut);

  await expect.poll(() => highlightPixels(page)).toBeGreaterThan(0);
  const [added] = await takeCalls(page, "highlight_add");
  const highlight = added.args!["highlight"] as Record<string, string>;
  expect(highlight).toMatchObject({ kind: "epub", root: "Notes", path: "Books/sample.epub" });
  expect(highlight["cfi"]).toMatch(/^epubcfi\(/);
  expect(highlight["quote"]).toContain("Chapter");

  // Reopened, the book draws the stored highlight again.
  await openPalette(page);
  await page.getByRole("combobox").fill(">Close tab");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: "Nixe Sample Book" })).toHaveCount(0);
  await openBook(page, BOOK);
  frame = await bookFrame(page, "This is chapter 1");
  await expect.poll(() => highlightPixels(page)).toBeGreaterThan(0);

  // Removed through the palette with the passage selected. The first click on a highlight opens its
  // menu at the pointer, also in WebKit since 27.2, which tells the clicks of a book frame. A second
  // click without a pause lands on the menu while it opens, so the two come at the pace of a hand.
  await frame.locator("h1").dblclick({ position: { x: 20, y: 10 }, delay: 100 });
  await expect
    .poll(() => frame.evaluate(() => document.getSelection()!.toString()))
    .toContain("Chapter");
  await openPalette(page);
  await page.getByRole("combobox").fill(">Remove highlight");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Highlight removed")).toBeVisible();
  await expect.poll(() => highlightPixels(page)).toBe(0);
  expect(await takeCalls(page, "highlight_remove")).toHaveLength(1);
});

test("a right click on a selection and on a highlight shows the highlight menu", async ({
  page,
}, testInfo) => {
  // WebKit before 27.2 delivers no events from the sandboxed frame: the header menu is its way
  // (below).
  test.skip(testInfo.project.name === "webkit", "no frame events in WebKit");
  await openSample(page);
  const frame = await bookFrame(page, "This is chapter 1");

  // Without a selection or a highlight the right click is the one of the engine.
  const plain = await frame.locator("h1").evaluate((el) => {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(plain).toBe(false);
  await expect(page.getByRole("menuitem")).toHaveCount(0);

  await frame.locator("h1").dblclick({ position: { x: 20, y: 10 } });
  await frame.locator("h1").click({ button: "right", position: { x: 20, y: 10 } });
  await expect(page.getByRole("menuitem", { name: "Highlight", exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "Highlight with comment" }).waitFor();
  await page.getByRole("menuitem", { name: "Highlight", exact: true }).click();
  expect(await takeCalls(page, "highlight_add")).toHaveLength(1);

  // A right click on the highlight offers its comment, Edit comment and Remove highlight.
  await frame.locator("h1").click({ button: "right", position: { x: 20, y: 10 } });
  await expect(page.getByRole("menuitem", { name: "Edit comment" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Remove highlight" }).click();
  await expect(page.getByText("Highlight removed")).toBeVisible();
  expect(await takeCalls(page, "highlight_remove")).toHaveLength(1);
});

test("the header menu highlights the selection and has an accessible name", async ({ page }) => {
  await openSample(page);
  const frame = await bookFrame(page, "This is chapter 1");
  const button = page.getByRole("button", { name: "Highlights" });

  await button.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Highlight", exact: true }).click();
  await expect(page.getByText("Select a passage of the book first")).toBeVisible();

  await frame.locator("h1").dblclick({ position: { x: 20, y: 10 } });
  await button.click();
  await page.getByRole("menuitem", { name: "Highlight", exact: true }).click();
  await expect.poll(async () => (await takeCalls(page, "highlight_add")).length).toBe(1);
});

test("the header writes the note of the highlights and opens it; a second run updates it", async ({
  page,
}) => {
  await openSample(page);
  const create = {
    click: async () => {
      await page.getByRole("button", { name: "Highlights", exact: true }).click();
      await page.getByRole("menuitem", { name: "Create note from highlights" }).click();
    },
  };

  // Without highlights no note is created.
  await create.click();
  await expect(page.getByText("This source has no highlights: no note was created")).toBeVisible();
  expect(await takeCalls(page, "create_file")).toEqual([]);

  const frame = await bookFrame(page, "This is chapter 1");
  await frame.locator("h1").dblclick({ position: { x: 20, y: 10 } });
  await page.keyboard.press(`${process.platform === "darwin" ? "Meta" : "Control"}+Shift+H`);
  await expect.poll(async () => (await takeCalls(page, "highlight_add")).length).toBe(1);

  await create.click();
  const tabs = page.getByRole("tablist", { name: "Open tabs" });
  const note = tabs.getByRole("tab", { name: /Nixe Sample Book highlights/, selected: true });
  await expect(note).toBeVisible();
  // `takeCalls` empties the whole list: the calls are taken once.
  const calls = await takeCalls(page);
  const created = calls.filter((c) => c.command === "create_file");
  expect(created.map((c) => c.args!["path"])).toEqual([
    "/demo/Notes/Nixe Sample Book highlights.md",
  ]);
  const written = calls.filter((c) => c.command === "replace_text_file");
  const text = written.at(-1)!.args!["content"] as string;
  expect(text).toContain('highlights_of: "Notes:Books/sample.epub"');
  expect(text).toMatch(/> .*Chapter/);
  expect(text).toMatch(
    /\[Open passage\]\(Books\/sample\.epub#highlight=\d{8}T\d{6}Z-[0-9a-f]{6}\)/,
  );

  // A second run from the book finds the same note and writes nothing new.
  await tabs.getByRole("tab", { name: "Nixe Sample Book", exact: true }).click();
  await expect(note).toHaveCount(0);
  await create.click();
  await expect(note).toBeVisible();
  await expect(tabs.getByRole("tab", { name: /Nixe Sample Book highlights/ })).toHaveCount(1);
  const again = await takeCalls(page);
  expect(again.filter((c) => c.command === "create_file")).toEqual([]);
  expect(again.filter((c) => c.command === "replace_text_file")).toEqual([]);
});
