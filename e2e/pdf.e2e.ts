// The PDF tab (#833): PDF.js renders the sample PDF of the demo build (`fixtures/vault/assets/doc.pdf`,
// two pages in Helvetica, a standard font that is not embedded in the file) under the content
// security policy of the app (ADR 0013).
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { FAKE_VAULT } from "./fake-vault";
import { HOME_TITLE, openNote, openPalette, ready } from "./steps";

const PDF = "/demo/Notes/assets/doc.pdf";

/** The policy of `src-tauri/tauri.conf.json` as a header value. */
function appCsp(): string {
  const conf = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
  const csp: Record<string, string> = conf.app.security.csp;
  return Object.entries(csp)
    .map(([directive, value]) => `${directive} ${value}`)
    .join("; ");
}

/**
 * Puts the policy of the app on the page, as the WebView has it, and records what it blocks. A
 * `<meta>` policy holds for everything loaded after it: PDF.js, its worker, its files and the style
 * sheet of the viewer. (A routed document with the header would cut the dev server's websocket.)
 */
async function withAppCsp(page: Page): Promise<void> {
  await page.evaluate((csp) => {
    const blocked: string[] = [];
    (window as unknown as { __cspBlocked: string[] }).__cspBlocked = blocked;
    document.addEventListener("securitypolicyviolation", (event) =>
      blocked.push(`${event.violatedDirective} ${event.blockedURI}`),
    );
    const meta = document.createElement("meta");
    meta.httpEquiv = "Content-Security-Policy";
    meta.content = csp;
    document.head.prepend(meta);
  }, appCsp());
}

/** The share of the pixels of a canvas that are not white: the text that PDF.js drew. */
function inkOf(canvas: HTMLCanvasElement): number {
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  let ink = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] < 128 && data[i + 3] > 0) ink++;
  return ink / (data.length / 4);
}

async function openPdf(page: Page, path: string): Promise<void> {
  await page.evaluate(
    (p) =>
      (window as unknown as { __nixeDev: { openPdf(p: string): Promise<void> } }).__nixeDev.openPdf(
        p,
      ),
    path,
  );
}

test("a PDF opens as a tab and renders its pages under the app's CSP", async ({ page }) => {
  const files: number[] = [];
  page.on("response", (response) => {
    if (new URL(response.url()).pathname.startsWith("/pdfjs/")) files.push(response.status());
  });
  await ready(page);
  await withAppCsp(page);

  await openPdf(page, PDF);

  await expect(page.getByRole("tab", { name: "doc.pdf", selected: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "doc.pdf" })).toBeVisible();
  const viewer = page.locator("app-pdf .pdfViewer");
  await expect(viewer.locator(".page")).toHaveCount(2);

  // The first page is drawn and its text is selectable in the text layer.
  const first = viewer.locator('.page[data-page-number="1"]');
  await expect(first.locator(".canvasWrapper canvas")).toBeVisible();
  await expect(first).toHaveAttribute("data-loaded", "true");
  await expect(first.locator(".textLayer")).toContainText("The first page of the sample PDF.");
  // The standard font draws the glyphs: the page is not blank.
  const canvas = first.locator(".canvasWrapper canvas");
  await expect.poll(() => canvas.evaluate(inkOf)).toBeGreaterThan(0.001);
  // Fitted to the width: the page fills the pane but for the margins of the viewer.
  const pane = await page.locator("app-pdf .viewport").boundingBox();
  const sheet = await first.boundingBox();
  expect(sheet!.width).toBeGreaterThan(pane!.width * 0.8);
  expect(sheet!.width).toBeLessThanOrEqual(pane!.width);

  // The second page is rendered when it scrolls into view.
  const second = viewer.locator('.page[data-page-number="2"]');
  await second.scrollIntoViewIfNeeded();
  await expect(second).toHaveAttribute("data-loaded", "true");
  await expect(second.locator(".textLayer")).toContainText("The second page of the sample PDF.");

  await expect
    .poll(() => second.locator(".canvasWrapper canvas").evaluate(inkOf))
    .toBeGreaterThan(0.001);

  // The worker and every other file of PDF.js came from the app; the policy blocked nothing.
  expect(files.length).toBeGreaterThan(0);
  expect(files.every((status) => status === 200 || status === 304)).toBe(true);
  expect(
    await page.evaluate(() => (window as unknown as { __cspBlocked: string[] }).__cspBlocked),
  ).toEqual([]);
});

test("the pages fit the width again after the window is resized", async ({ page }) => {
  await ready(page);
  await openPdf(page, PDF);
  const first = page.locator('app-pdf .page[data-page-number="1"]');
  await expect(first).toHaveAttribute("data-loaded", "true");
  const before = (await first.boundingBox())!.width;

  await page.setViewportSize({ width: 900, height: 800 });

  await expect.poll(async () => (await first.boundingBox())!.width).toBeLessThan(before - 100);
  const pane = (await page.locator("app-pdf .viewport").boundingBox())!;
  expect((await first.boundingBox())!.width).toBeGreaterThan(pane.width * 0.8);
});

test("a second open focuses the tab of the PDF", async ({ page }) => {
  await ready(page);
  await openPdf(page, PDF);
  await expect(page.getByRole("tab", { name: "doc.pdf" })).toBeVisible();
  await page.getByRole("treeitem").first().click();

  await openPdf(page, PDF);

  await expect(page.getByRole("tab", { name: "doc.pdf" })).toHaveCount(1);
  await expect(page.getByRole("tab", { name: "doc.pdf", selected: true })).toBeVisible();
});

async function runCommand(page: Page, title: string): Promise<void> {
  await openPalette(page);
  await page.getByRole("combobox").fill(`>${title}`);
  await page.getByRole("option", { name: new RegExp(title) }).click();
}

test("zoom acts on the PDF, keeps the place and leaves the note zoom", async ({ page }) => {
  await ready(page);
  await openPdf(page, PDF);
  const first = page.locator('app-pdf .page[data-page-number="1"]');
  await expect(first).toHaveAttribute("data-loaded", "true");
  const fit = page.getByRole("button", { name: "Fit width" });
  await expect(fit).toHaveAttribute("aria-pressed", "true");
  const level = page.locator("app-pdf .level");
  const statusLevel = page.locator("hx-status-zoom .hx-status-zoom-level");
  const viewport = page.locator("app-pdf .viewport");
  /** Where the top of the view lies on the second page, as a share of its height. */
  const place = () =>
    viewport.evaluate((el) => {
      const second = el.querySelector<HTMLElement>('.page[data-page-number="2"]')!;
      return (el.scrollTop - second.offsetTop) / second.offsetHeight;
    });
  await viewport.evaluate((el) => {
    const second = el.querySelector<HTMLElement>('.page[data-page-number="2"]')!;
    el.scrollTop = second.offsetTop + second.offsetHeight / 4;
  });
  const before = await place();
  const width = (await first.boundingBox())!.width;

  // The demo has no native menu, which holds the zoom shortcuts: the palette runs the commands.
  await runCommand(page, "Zoom out");

  await expect(fit).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await first.boundingBox())!.width).toBeLessThan(width);
  expect(Math.abs((await place()) - before)).toBeLessThan(0.05);
  const zoomed = (await level.textContent())!.trim();
  await expect(statusLevel).toHaveText(zoomed);

  const box = (await viewport.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 100);
  await page.keyboard.up("Control");
  await expect(level).not.toHaveText(zoomed);

  await runCommand(page, "Actual size");
  await expect(fit).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await first.boundingBox())!.width).toBeCloseTo(width, -1);

  // A note shows the zoom of the notes, which none of this changed.
  await openNote(page, HOME_TITLE);
  await expect(statusLevel).toHaveText("100%");
});

// Page navigation and links (#836).
const pageField = (page: Page) => page.getByRole("textbox", { name: "Page number" });

test("previous, next, the page field and the keys move by a page and follow the scrolling", async ({
  page,
}) => {
  await ready(page);
  await openPdf(page, PDF);
  const viewport = page.locator("app-pdf .viewport");
  const field = pageField(page);
  await expect(viewer(page).locator('.page[data-page-number="1"]')).toHaveAttribute(
    "data-loaded",
    "true",
  );
  await expect(field).toHaveValue("1");
  await expect(page.locator("app-pdf .count")).toHaveText("/ 2");
  // The page area has the keys when the tab opens.
  await expect(viewport).toBeFocused();

  await page.getByRole("button", { name: "Next page" }).click();
  await expect(field).toHaveValue("2");
  await expect(page.getByRole("button", { name: "Next page" })).toBeDisabled();
  await page.getByRole("button", { name: "Previous page" }).click();
  await expect(field).toHaveValue("1");

  await field.fill("2");
  await field.press("Enter");
  await expect(field).toHaveValue("2");
  for (const invalid of ["x", "7", "0"]) {
    await field.fill(invalid);
    await field.press("Enter");
    await expect(field).toHaveValue("2");
  }
  // Keys typed into the field stay there.
  await field.press("Home");
  await field.press("ArrowLeft");
  await expect(field).toHaveValue("2");
  await expect(field).toBeFocused();

  // The field follows the scrolling.
  await viewport.evaluate((el) => (el.scrollTop = 0));
  await expect(field).toHaveValue("1");

  await viewport.focus();
  for (const [key, expected] of [
    ["End", "2"],
    ["Home", "1"],
    ["PageDown", "2"],
    ["PageUp", "1"],
    ["ArrowRight", "2"],
    ["ArrowLeft", "1"],
  ]) {
    await page.keyboard.press(key);
    await expect(field, key).toHaveValue(expected);
  }
});

/** The bytes of the link fixture (`fixtures/pdf/links.mjs`): every kind of link, a form, scripts. */
const LINKS_PDF = [...readFileSync("fixtures/pdf/links.pdf")];

function viewer(page: Page) {
  return page.locator("app-pdf .pdfViewer");
}

/** Clicks the middle of a line of the first page, where its link lies over the text. */
async function clickLine(
  page: Page,
  text: string,
  options: Parameters<Page["mouse"]["click"]>[2] = {},
): Promise<void> {
  const line = viewer(page)
    .locator('.page[data-page-number="1"] .textLayer')
    .getByText(text, { exact: true });
  await line.scrollIntoViewIfNeeded();
  const box = (await line.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, options);
}

const opened = (page: Page) =>
  page.evaluate(() => [...((window as { __demoOpened?: string[] }).__demoOpened ?? [])]);

test("links jump inside the document or open in the system browser; no script, form or attachment runs", async ({
  page,
}) => {
  await ready(page, { fake: true, script: { ...FAKE_VAULT, read_pdf: LINKS_PDF } });
  const navigations: string[] = [];
  page.on("framenavigated", (frame) => navigations.push(frame.url()));
  const popups: string[] = [];
  page.context().on("page", (popup) => popups.push(popup.url()));
  const downloads: string[] = [];
  page.on("download", (download) => downloads.push(download.suggestedFilename()));
  const url = page.url();

  await openPdf(page, "/fake/Notes/links.pdf");
  const first = viewer(page).locator('.page[data-page-number="1"]');
  await expect(first.locator(".annotationLayer .linkAnnotation").first()).toBeAttached();
  await expect(first.locator(".textLayer")).toContainText("JavaScript action");
  const field = pageField(page);
  // The open action and the document script would have shown page 2.
  await expect(field).toHaveValue("1");

  // Internal links and named destinations jump; Home goes back to the first page.
  for (const line of ["Internal link to page 2", "Named destination chapter2"]) {
    await clickLine(page, line);
    await expect(field, line).toHaveValue("2");
    await page.locator("app-pdf .viewport").focus();
    await page.keyboard.press("Home");
    await expect(field).toHaveValue("1");
  }

  // http, https and mailto go to the system opener, also with a modifier; the middle button does nothing.
  await clickLine(page, "Web link https");
  await clickLine(page, "Web link http");
  await clickLine(page, "Mail link", { modifiers: ["Shift"] });
  await clickLine(page, "Web link https", { button: "middle" });
  // A URL in the text, which PDF.js makes a link of, as well.
  await first.locator('.annotationLayer a[href="https://example.net/text"]').click();
  await expect
    .poll(() => opened(page))
    .toEqual([
      "https://example.com/paper",
      "http://example.org/",
      "mailto:author@example.com",
      "https://example.net/text",
    ]);

  // Every other scheme, a launch action and a JavaScript action do nothing.
  for (const line of [
    "FTP link",
    "Telephone link",
    "File link",
    "JavaScript URI",
    "Launch action",
    "JavaScript action",
  ])
    await clickLine(page, line);
  // The form field shows its value and is no control; its attachment does not open.
  await expect(
    first.locator(".annotationLayer").locator("input, textarea, select, button"),
  ).toHaveCount(0);
  const attachment = first.locator(".annotationLayer .fileAttachmentAnnotation");
  await attachment.dblclick();
  // A last link that opens: what the clicks before it did has happened by then.
  await clickLine(page, "Mail link");
  await expect
    .poll(() => opened(page))
    .toEqual([
      "https://example.com/paper",
      "http://example.org/",
      "mailto:author@example.com",
      "https://example.net/text",
      "mailto:author@example.com",
    ]);

  await expect(field).toHaveValue("1");
  expect(page.url()).toBe(url);
  expect(navigations).toEqual([]);
  expect(popups).toEqual([]);
  expect(downloads).toEqual([]);
});

// Find in a PDF (#839).
test("Mod+F finds text on every page, steps with wrap-around, counts zero without error and closes clean", async ({
  page,
}) => {
  await ready(page);
  await openPdf(page, PDF);
  const viewer = page.locator("app-pdf .pdfViewer");
  await expect(viewer.locator(".page")).toHaveCount(2);
  await expect(viewer.locator('.page[data-page-number="1"] .textLayer')).toContainText(
    "The first page",
  );
  const count = page.locator("app-pdf .find-count");
  const input = page.getByRole("textbox", { name: "Find in PDF" });

  await page.keyboard.press("ControlOrMeta+F");
  await expect(page.getByRole("search")).toBeVisible();
  await expect(input).toBeFocused();

  // "page of the sample" is on both pages, the second of which has not been drawn yet.
  await input.fill("page of the sample");
  await expect(count).toHaveText("1 / 2");
  await expect(viewer.locator(".textLayer .highlight").first()).toBeVisible();
  await input.press("Enter");
  await expect(count).toHaveText("2 / 2");
  await input.press("Enter");
  await expect(count).toHaveText("1 / 2");
  await input.press("Shift+Enter");
  await expect(count).toHaveText("2 / 2");
  await page.getByRole("button", { name: "Next match" }).click();
  await expect(count).toHaveText("1 / 2");
  await page.getByRole("button", { name: "Previous match" }).click();
  await expect(count).toHaveText("2 / 2");

  await input.fill("no such words");
  await expect(count).toHaveText("No matches");
  await expect(viewer.locator(".textLayer .highlight")).toHaveCount(0);

  await input.fill("PAGE OF THE SAMPLE");
  await expect(count).toHaveText(/\/ 2$/);
  await input.press("Escape");
  await expect(page.getByRole("search")).toHaveCount(0);
  await expect(viewer.locator(".textLayer .highlight")).toHaveCount(0);
});
