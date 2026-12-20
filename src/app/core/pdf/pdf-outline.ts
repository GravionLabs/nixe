import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

import type { OutlineHeading } from "../outline/outline-core";

/** The most entries read from an outline; a document with more shows the first ones. */
export const MAX_PDF_OUTLINE = 5000;

/** An entry of the outline as PDF.js returns it (`getOutline()`), the parts used here. */
interface RawOutlineItem {
  title?: unknown;
  dest?: unknown;
  url?: unknown;
  items?: readonly RawOutlineItem[];
}

/** The 1-based page a destination points to, or null when it does not resolve to a page. */
export async function destinationPage(
  document: PDFDocumentProxy,
  dest: string | unknown[] | null,
): Promise<number | null> {
  try {
    const explicit = typeof dest === "string" ? await document.getDestination(dest) : dest;
    const target: unknown = explicit?.[0];
    if (typeof target === "number") return Number.isInteger(target) ? target + 1 : null;
    if (target && typeof target === "object")
      return (
        (await document.getPageIndex(target as Parameters<typeof document.getPageIndex>[0])) + 1
      );
  } catch {
    // A broken destination goes nowhere; the entry stays in the list.
  }
  return null;
}

/** The entries of the outline of a PDF in document order, with their depth as level (from 1). */
export async function readPdfOutline(document: PDFDocumentProxy): Promise<OutlineHeading[]> {
  const raw = (await document.getOutline().catch(() => null)) as readonly RawOutlineItem[] | null;
  const out: OutlineHeading[] = [];
  const walk = async (items: readonly RawOutlineItem[], level: number): Promise<void> => {
    for (const item of items) {
      if (out.length >= MAX_PDF_OUTLINE) return;
      const dest =
        typeof item.dest === "string" || Array.isArray(item.dest)
          ? (item.dest as string | unknown[])
          : null;
      const url = typeof item.url === "string" ? item.url : null;
      const title = typeof item.title === "string" ? item.title.replace(/\s+/g, " ").trim() : "";
      out.push({
        level,
        text: title || $localize`:@@pdf.outline.untitled:Untitled`,
        line: 0,
        pdf: { dest, url, page: dest ? await destinationPage(document, dest) : null },
      });
      if (Array.isArray(item.items)) await walk(item.items as RawOutlineItem[], level + 1);
    }
  };
  await walk(raw ?? [], 1);
  return out;
}

/**
 * Index of the entry of the page `page`: the one with the greatest page at or before it, the later
 * one of equals. -1 before the first entry, or when no entry resolved to a page.
 */
export function currentPdfEntry(entries: readonly OutlineHeading[], page: number): number {
  let best = -1;
  let bestPage = 0;
  entries.forEach((entry, i) => {
    const at = entry.pdf?.page;
    if (at != null && at <= page && at >= bestPage) {
      best = i;
      bestPage = at;
    }
  });
  return best;
}
