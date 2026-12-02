import { describe, expect, it } from "vitest";

import { clampPdfPosition, parsePdfPosition, pdfPosition, samePdfPosition } from "./pdf-position";

describe("pdf-position", () => {
  it("keeps the offset between 0 and 1 and rounds it", () => {
    expect(pdfPosition(2, -0.3)).toEqual({ page: 2, offset: 0 });
    expect(pdfPosition(2, 1.7)).toEqual({ page: 2, offset: 1 });
    expect(pdfPosition(2, Number.NaN)).toEqual({ page: 2, offset: 0 });
    expect(pdfPosition(2, 0.123456)).toEqual({ page: 2, offset: 0.1235 });
  });

  it("compares positions by page and offset", () => {
    expect(samePdfPosition(pdfPosition(2, 0.5), { page: 2, offset: 0.5 })).toBe(true);
    expect(samePdfPosition(pdfPosition(2, 0.5), { page: 3, offset: 0.5 })).toBe(false);
    expect(samePdfPosition(null, pdfPosition(1, 0))).toBe(false);
  });

  it("parses the file of the same PDF only", () => {
    const text = JSON.stringify({ root: "V", path: "a.pdf", page: 4, offset: 1 });
    expect(parsePdfPosition(text, "V", "a.pdf")).toEqual({ page: 4, offset: 1 });
    expect(parsePdfPosition(text, "V", "b.pdf")).toBeNull();
    expect(parsePdfPosition(text, "W", "a.pdf")).toBeNull();
  });

  it("opens a page beyond the page count at the top of the last page", () => {
    expect(clampPdfPosition({ page: 9, offset: 0.5 }, 4)).toEqual({ page: 4, offset: 0 });
    expect(clampPdfPosition({ page: 4, offset: 0.5 }, 4)).toEqual({ page: 4, offset: 0.5 });
    expect(clampPdfPosition({ page: 3, offset: 0.5 }, 0)).toEqual({ page: 1, offset: 0 });
  });
});
