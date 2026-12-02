import type { Highlight } from "../../core/file/backend";
import { findQuote, slicesOf } from "../../core/highlights/text-quote";
import type { TextQuote } from "../../core/highlights/text-quote";
import { layerText } from "../../core/pdf/pdf-highlights";

/** The class of the layer that holds the highlights of a page, beside the text layer of PDF.js. */
export const HIGHLIGHT_LAYER = "nixe-highlights";

/** The text quote anchor of a stored PDF highlight. */
export function anchorOf(highlight: Highlight): TextQuote {
  return { quote: highlight.quote, prefix: highlight.prefix ?? "", suffix: highlight.suffix ?? "" };
}

/**
 * Draws the highlights of one page (#829): the layer of the page is replaced as a whole, so a page
 * that PDF.js draws again (a zoom, a scroll back into view) never shows a highlight twice. Each
 * rectangle is a share of the text layer, so it stays in place while PDF.js scales the page. A
 * highlight whose quote is not in the text of the page is not drawn. Returns the layer, or null
 * when the page has nothing to draw.
 */
export function drawPageHighlights(
  pageDiv: HTMLElement,
  highlights: readonly Highlight[],
): HTMLElement | null {
  for (const old of pageDiv.querySelectorAll(`.${HIGHLIGHT_LAYER}`)) old.remove();
  const textLayer = pageDiv.querySelector<HTMLElement>(".textLayer");
  if (!textLayer || highlights.length === 0) return null;
  const box = textLayer.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return null;
  const text = layerText(textLayer);
  const doc = pageDiv.ownerDocument;
  const layer = doc.createElement("div");
  layer.className = HIGHLIGHT_LAYER;
  layer.setAttribute("aria-hidden", "true");
  for (const highlight of highlights) {
    const span = findQuote(text.model.text, anchorOf(highlight));
    if (!span) continue;
    for (const slice of slicesOf(text.model, span)) {
      const range = doc.createRange();
      range.setStart(text.nodes[slice.part]!, slice.from);
      range.setEnd(text.nodes[slice.part]!, slice.to);
      for (const rect of range.getClientRects()) {
        if (rect.width <= 0 || rect.height <= 0) continue;
        const mark = doc.createElement("div");
        mark.dataset["highlight"] = highlight.id;
        mark.style.left = `${((rect.left - box.left) / box.width) * 100}%`;
        mark.style.top = `${((rect.top - box.top) / box.height) * 100}%`;
        mark.style.width = `${(rect.width / box.width) * 100}%`;
        mark.style.height = `${(rect.height / box.height) * 100}%`;
        layer.append(mark);
      }
    }
  }
  if (layer.childElementCount === 0) return null;
  // Under the text layer, so the text stays selectable; over the canvas of the page.
  textLayer.before(layer);
  return layer;
}

/** The id of the drawn highlight under a point of the viewport; the first drawn wins. */
export function highlightIdAt(root: ParentNode, x: number, y: number): string | null {
  for (const mark of root.querySelectorAll<HTMLElement>(`.${HIGHLIGHT_LAYER} > [data-highlight]`)) {
    const r = mark.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
      return mark.dataset["highlight"] ?? null;
    }
  }
  return null;
}
