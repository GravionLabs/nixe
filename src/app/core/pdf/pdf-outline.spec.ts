import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";

import type { OutlineHeading } from "../outline/outline-core";
import { currentPdfEntry, destinationPage, MAX_PDF_OUTLINE, readPdfOutline } from "./pdf-outline";

const REF = { num: 7, gen: 0 };

function fakeDocument(outline: unknown, named: Record<string, unknown[] | null> = {}) {
  return {
    getOutline: () =>
      outline instanceof Error ? Promise.reject(outline) : Promise.resolve(outline),
    getDestination: (name: string) => Promise.resolve(named[name] ?? null),
    getPageIndex: (ref: { num: number }) =>
      ref.num === 7 ? Promise.resolve(2) : Promise.reject(new Error("no page")),
  } as unknown as PDFDocumentProxy;
}

const entry = (page: number | null): OutlineHeading => ({
  level: 1,
  text: "x",
  line: 0,
  pdf: { dest: null, url: null, page },
});

describe("destinationPage", () => {
  it("resolves an explicit destination, a named one and a plain page number", async () => {
    const doc = fakeDocument([], { intro: [REF, { name: "Fit" }] });
    expect(await destinationPage(doc, [REF, { name: "XYZ" }, 0, 0, null])).toBe(3);
    expect(await destinationPage(doc, "intro")).toBe(3);
    expect(await destinationPage(doc, [4, { name: "Fit" }])).toBe(5);
  });

  it("gives null for what does not resolve", async () => {
    const doc = fakeDocument([]);
    expect(await destinationPage(doc, "missing")).toBeNull();
    expect(await destinationPage(doc, [{ num: 99, gen: 0 }])).toBeNull();
    expect(await destinationPage(doc, [])).toBeNull();
    expect(await destinationPage(doc, null)).toBeNull();
  });
});

describe("readPdfOutline", () => {
  it("flattens the nested outline with the depth as level", async () => {
    const doc = fakeDocument(
      [
        {
          title: "  One \n two ",
          dest: [REF, { name: "Fit" }],
          items: [{ title: "Child", dest: "intro", items: [{ title: "Deep", dest: null }] }],
        },
        { title: "Web", url: "https://example.com/", dest: null, items: [] },
      ],
      { intro: [REF] },
    );
    const entries = await readPdfOutline(doc);
    expect(entries.map((e) => [e.level, e.text])).toEqual([
      [1, "One two"],
      [2, "Child"],
      [3, "Deep"],
      [1, "Web"],
    ]);
    expect(entries.map((e) => e.pdf?.page)).toEqual([3, 3, null, null]);
    expect(entries[3]!.pdf?.url).toBe("https://example.com/");
    expect(entries.every((e) => e.line === 0)).toBe(true);
  });

  it("names an entry without a title and ignores a title that is no text", async () => {
    const entries = await readPdfOutline(fakeDocument([{ title: "" }, { title: 5 }]));
    expect(entries.map((e) => e.text)).toEqual(["Untitled", "Untitled"]);
  });

  it("gives no entries for a PDF without an outline or one that cannot be read", async () => {
    expect(await readPdfOutline(fakeDocument(null))).toEqual([]);
    expect(await readPdfOutline(fakeDocument(new Error("broken")))).toEqual([]);
  });

  it("reads at most MAX_PDF_OUTLINE entries", async () => {
    const items = Array.from({ length: MAX_PDF_OUTLINE + 10 }, (_, i) => ({ title: `T${i}` }));
    expect(await readPdfOutline(fakeDocument(items))).toHaveLength(MAX_PDF_OUTLINE);
  });
});

describe("currentPdfEntry", () => {
  it("picks the entry with the greatest page at or before the page, the later of equals", () => {
    const entries = [entry(1), entry(3), entry(3), entry(6), entry(null)];
    expect(currentPdfEntry(entries, 1)).toBe(0);
    expect(currentPdfEntry(entries, 4)).toBe(2);
    expect(currentPdfEntry(entries, 9)).toBe(3);
  });

  it("is -1 before the first entry or without a resolved page", () => {
    expect(currentPdfEntry([entry(3)], 2)).toBe(-1);
    expect(currentPdfEntry([entry(null)], 2)).toBe(-1);
    expect(currentPdfEntry([], 2)).toBe(-1);
  });
});
