/**
 * Where a PDF was read (#838): the 1-based page at the top of the view and the share of that page
 * above the top of the view (0 to 1). It holds no pixels and no zoom, so it survives a change of
 * either.
 */
export interface PdfPosition {
  readonly page: number;
  readonly offset: number;
}

/** The file of a position in `.nixe/pdf/`: the position with the PDF it belongs to. */
export interface StoredPdfPosition extends PdfPosition {
  readonly root: string;
  readonly path: string;
}

/** Rounds the offset so a position read back from the view compares equal to the one shown. */
export function pdfPosition(page: number, offset: number): PdfPosition {
  const share = Math.min(Math.max(Number.isFinite(offset) ? offset : 0, 0), 1);
  return { page, offset: Math.round(share * 10_000) / 10_000 };
}

export function samePdfPosition(a: PdfPosition | null, b: PdfPosition | null): boolean {
  return a !== null && b !== null && a.page === b.page && a.offset === b.offset;
}

/**
 * The position of a stored text; a damaged text, another shape, a page that is no whole number
 * from 1, an offset outside 0 to 1 and the file of another PDF give `null`.
 */
export function parsePdfPosition(
  text: string | null,
  root: string,
  relPath: string,
): PdfPosition | null {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null) return null;
    const { root: r, path: p, page, offset } = value as Partial<StoredPdfPosition>;
    if (r !== root || p !== relPath) return null;
    if (typeof page !== "number" || !Number.isInteger(page) || page < 1) return null;
    if (typeof offset !== "number" || !(offset >= 0 && offset <= 1)) return null;
    return pdfPosition(page, offset);
  } catch {
    return null;
  }
}

/** A position beyond the last page opens at the top of the last page. */
export function clampPdfPosition(position: PdfPosition, pageCount: number): PdfPosition {
  if (pageCount < 1) return pdfPosition(1, 0);
  return position.page > pageCount ? pdfPosition(pageCount, 0) : position;
}
