// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from "vitest";

import { createPdfLinkService, openablePdfUrl } from "./pdf-links";
import type { PdfViewerModule } from "./pdfjs";

let pdfjs: PdfViewerModule;

beforeAll(async () => {
  // `pdf_viewer.mjs` reads the API from the `globalThis.pdfjsLib` that `pdf.mjs` sets.
  await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs = await import("pdfjs-dist/legacy/web/pdf_viewer.mjs");
});

function service() {
  const opened: string[] = [];
  const links = createPdfLinkService(pdfjs, new pdfjs.EventBus(), (url) => opened.push(url));
  return { links, opened };
}

/** Clicks `link` as the user does; true when the browser would follow it. */
function click(link: HTMLAnchorElement, init: MouseEventInit = {}): boolean {
  return link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
}

describe("openablePdfUrl", () => {
  it.each([
    ["https://example.com/paper", "https://example.com/paper"],
    ["http://example.org", "http://example.org/"],
    ["mailto:author@example.com", "mailto:author@example.com"],
    ["HTTPS://Example.com/", "https://example.com/"],
  ])("opens %s", (url, expected) => {
    expect(openablePdfUrl(url)).toBe(expected);
  });

  it.each([
    "ftp://example.com/file.txt",
    "tel:+41000000000",
    "file:///etc/hosts",
    "javascript:alert(1)",
    "data:text/html,<p>",
    "calc.exe",
    "",
  ])("opens nothing for %s", (url) => {
    expect(openablePdfUrl(url)).toBeNull();
  });
});

describe("createPdfLinkService", () => {
  it("is a PDFLinkService of PDF.js", () => {
    expect(service().links).toBeInstanceOf(pdfjs.PDFLinkService);
  });

  it("opens an http, https or mailto link with the system opener and never follows it", () => {
    const { links, opened } = service();
    for (const url of ["https://example.com/paper", "mailto:author@example.com"]) {
      const link = document.createElement("a");
      links.addLinkAttributes(link, url, true);

      expect(link.getAttribute("href")).toBe(url);
      expect(link.title).toBe(url);
      expect(link.hasAttribute("target")).toBe(false);
      expect(link.rel).toBe("noopener noreferrer nofollow");
      expect(click(link)).toBe(false);
      expect(click(link, { ctrlKey: true, shiftKey: true })).toBe(false);
    }
    expect(opened).toEqual([
      "https://example.com/paper",
      "https://example.com/paper",
      "mailto:author@example.com",
      "mailto:author@example.com",
    ]);
  });

  it("does nothing for a link of any other scheme", () => {
    const { links, opened } = service();
    for (const url of ["ftp://example.com/file.txt", "tel:+41000000000", "file:///etc/hosts"]) {
      const link = document.createElement("a");
      links.addLinkAttributes(link, url);

      expect(link.hasAttribute("href")).toBe(false);
      expect(link.title).toBe(`Not opened: ${url}`);
      expect(click(link)).toBe(false);
    }
    expect(opened).toEqual([]);
  });

  it("shows a link without its user name and password", () => {
    const { links } = service();
    const link = document.createElement("a");
    links.addLinkAttributes(link, "https://user:secret@example.com/");

    expect(link.title).toBe("https://example.com/");
  });

  it("gives no attachment content, so no attachment opens", async () => {
    await expect(service().links.getAttachmentContent("note.txt")).resolves.toBeNull();
  });

  it("jumps to a named destination inside the document", async () => {
    const { links } = service();
    const scrollPageIntoView = vi.fn();
    const page2 = { num: 4, gen: 0 };
    links.setViewer({ scrollPageIntoView } as never);
    links.setDocument({
      pagesMapper: { pagesNumber: 2 },
      getDestination: async (name: string) =>
        name === "chapter2" ? [page2, { name: "XYZ" }, 0, 792, null] : null,
      cachedPageNumber: (ref: unknown) => (ref === page2 ? 2 : null),
    } as never);

    await links.goToDestination("chapter2");

    expect(scrollPageIntoView).toHaveBeenCalledWith(expect.objectContaining({ pageNumber: 2 }));
  });
});
