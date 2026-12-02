import type { TextPart } from "../find/find-core";
import type { TextModel, TextQuote, TextSpan } from "../highlights/text-quote";
import { buildText, findQuote, quoteOf } from "../highlights/text-quote";

/**
 * The text of a PDF page for its highlights (#829, docs/highlights.md): the anchor is the page and
 * a text quote of the page text (`text-quote.ts`), never screen rectangles, so a highlight shows at
 * every zoom level. The page text is the same from the text layer that PDF.js draws (a span per
 * text item, a `<br>` at the end of a line) and from `getTextContent()` of the page, which the note
 * of the highlights reads without drawing a page.
 */

/** The text of a page with the text nodes its parts come from (one part per node). */
export interface PageText {
  model: TextModel;
  nodes: Text[];
}

/**
 * One item of `getTextContent()`: a run of text (`str`, `hasEOL`), or a marked-content marker
 * (`type`), which holds no text.
 */
export type PdfTextItem = { str: string; hasEOL?: boolean } | { type: string };

/** The parts of the items of a page: the text of each item, a new line after one that ends a line. */
export function contentParts(items: readonly PdfTextItem[]): TextPart[] {
  const parts: TextPart[] = [];
  let group = 0;
  for (const item of items) {
    if (!("str" in item)) continue;
    if (item.str) parts.push({ text: item.str, group });
    if (item.hasEOL) group++;
  }
  return parts;
}

/** The text model of the items of a page. */
export function contentText(items: readonly PdfTextItem[]): TextModel {
  return buildText(contentParts(items));
}

/**
 * The text of the text layer of a page: every text node is a part, a `<br>` starts a new line, as
 * `contentParts` does for the items the layer was drawn from.
 */
export function layerText(layer: Element): PageText {
  const parts: TextPart[] = [];
  const nodes: Text[] = [];
  let group = 0;
  const walker = layer.ownerDocument.createTreeWalker(layer, NodeFilter.SHOW_ALL);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeName === "BR") group++;
    else if (node.nodeType === Node.TEXT_NODE && (node as Text).data) {
      parts.push({ text: (node as Text).data, group });
      nodes.push(node as Text);
    }
  }
  return { model: buildText(parts), nodes };
}

/** True when the page has text that can be selected: a scanned page has none. */
export function hasText(model: TextModel): boolean {
  return model.text.trim() !== "";
}

/**
 * The span of the page text that a range of the text layer covers; null when it covers no text. A
 * range end at an element (a triple click, Select all) counts from the text nodes around it.
 */
export function rangeSpan(page: PageText, range: Range): TextSpan | null {
  let start = -1;
  let end = -1;
  page.nodes.forEach((node, part) => {
    const length = node.data.length;
    const from =
      node === range.startContainer ? range.startOffset : range.comparePoint(node, 0) >= 0 ? 0 : -1;
    const to =
      node === range.endContainer
        ? range.endOffset
        : range.comparePoint(node, length) <= 0
          ? length
          : -1;
    if (from < 0 || to < 0 || to <= from) return;
    const at = page.model.offsets[part]!;
    if (start < 0) start = at[from]!;
    end = at[to]!;
  });
  return start >= 0 && end > start ? { start, end } : null;
}

/** The text quote anchor of a range of the page; null when it holds no text. */
export function rangeQuote(page: PageText, range: Range): TextQuote | null {
  const span = rangeSpan(page, range);
  return span ? quoteOf(page.model.text, span) : null;
}

/** The place of a highlight on its page: the index of its quote in the page text, else null. */
export function positionOnPage(model: TextModel, anchor: TextQuote): number | null {
  return findQuote(model.text, anchor)?.start ?? null;
}

/** True when the spans share text; spans that only touch do not. */
export function spansOverlap(a: TextSpan, b: TextSpan): boolean {
  return a.start < b.end && b.start < a.end;
}
