import { describe, expect, it } from "vitest";

import type { Highlight } from "../file/backend";
import { matchHighlight, type HighlightSource } from "./highlight-source";

const highlight = (over: Partial<Highlight>) => over as Highlight;
const CFI = "epubcfi(/6/4!/4/2,/1:0,/1:5)";
const inBook = highlight({ kind: "epub", root: "v", path: "Books/a.epub", cfi: CFI, page: null });
const inPdf = highlight({ kind: "pdf", root: "v", path: "Papers/a.pdf", cfi: null, page: 2 });
const book: HighlightSource = { kind: "epub", at: { root: "v", rel: "Books/a.epub" } };
const pdf: HighlightSource = { kind: "pdf", at: { root: "v", rel: "Papers/a.pdf" } };

describe("matchHighlight", () => {
  it("gives the highlight of the open book and of the open PDF", () => {
    expect(matchHighlight(inBook, book)).toEqual({ highlight: inBook, message: null });
    expect(matchHighlight(inPdf, pdf)).toEqual({ highlight: inPdf, message: null });
  });

  it.each<[string, Highlight, HighlightSource]>([
    ["another path", highlight({ ...inBook, path: "Books/b.epub" }), book],
    ["another root", highlight({ ...inPdf, root: "Papers" }), pdf],
    ["another kind", highlight({ ...inPdf, path: "Books/a.epub", cfi: CFI }), book],
    ["a book without a CFI", highlight({ ...inBook, cfi: null }), book],
    ["a PDF without a page", highlight({ ...inPdf, page: null }), pdf],
    ["a document outside every root", inBook, { kind: "epub", at: null }],
  ])("says that a highlight belongs to another source: %s", (_, found, source) => {
    expect(matchHighlight(found, source)).toEqual({
      highlight: null,
      message: "The highlight belongs to another source",
    });
  });

  it("says that a highlight is gone", () => {
    expect(matchHighlight(null, book)).toEqual({
      highlight: null,
      message: "The highlight no longer exists",
    });
  });
});
