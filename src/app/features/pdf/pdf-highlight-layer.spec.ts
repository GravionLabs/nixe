// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Highlight } from "../../core/file/backend";
import {
  HIGHLIGHT_LAYER,
  anchorOf,
  drawPageHighlights,
  highlightIdAt,
} from "./pdf-highlight-layer";

/** A stored PDF highlight of page 1. */
function pdfHighlight(id: string, quote: string, extra: Partial<Highlight> = {}): Highlight {
  return {
    id,
    kind: "pdf",
    root: "v",
    path: "Papers/doc.pdf",
    created: "2026-12-02T11:15:00+01:00",
    cfi: null,
    url: null,
    page: 1,
    prefix: "",
    suffix: "",
    quote,
    comment: "",
    ...extra,
  };
}

const original = Range.prototype.getClientRects;

/**
 * jsdom lays nothing out: the text layer is 400 × 800 px at (100, 50), and a range of a text node
 * is one line 10 px high, 5 px per character, at the line of its node.
 */
function layout(textLayer: HTMLElement): void {
  textLayer.getBoundingClientRect = () => new DOMRect(100, 50, 400, 800);
  Range.prototype.getClientRects = function (this: Range) {
    const line = [...textLayer.querySelectorAll("span")].indexOf(
      this.startContainer.parentElement as HTMLSpanElement,
    );
    const rect = new DOMRect(
      100 + this.startOffset * 5,
      50 + line * 20,
      (this.endOffset - this.startOffset) * 5,
      10,
    );
    return [rect] as unknown as DOMRectList;
  };
}

function page(): { div: HTMLElement; textLayer: HTMLElement } {
  const div = document.createElement("div");
  div.className = "page";
  div.innerHTML =
    '<div class="canvasWrapper"></div><div class="textLayer"><span>Emma Woodhouse, handsome,</span>' +
    '<br role="presentation"><span>clever, and rich</span></div><div class="annotationLayer"></div>';
  document.body.replaceChildren(div);
  const textLayer = div.querySelector<HTMLElement>(".textLayer")!;
  layout(textLayer);
  return { div, textLayer };
}

describe("drawPageHighlights", () => {
  beforeEach(() => document.body.replaceChildren());
  afterEach(() => {
    Range.prototype.getClientRects = original;
  });

  it("draws each highlight as shares of the text layer, under it", () => {
    const { div, textLayer } = page();
    const layer = drawPageHighlights(div, [pdfHighlight("a", "Woodhouse")])!;

    expect(layer.className).toBe(HIGHLIGHT_LAYER);
    expect(layer.nextElementSibling).toBe(textLayer);
    const [mark, ...more] = [...layer.children] as HTMLElement[];
    expect(more).toEqual([]);
    expect(mark!.dataset["highlight"]).toBe("a");
    // "Woodhouse" starts at character 5 of the first line: 25 px of 400.
    expect(mark!.style.left).toBe("6.25%");
    expect(mark!.style.top).toBe("0%");
    expect(mark!.style.width).toBe(`${(45 / 400) * 100}%`);
    expect(mark!.style.height).toBe("1.25%");
  });

  it("draws a quote over two lines with a rectangle per line", () => {
    const { div } = page();
    const layer = drawPageHighlights(div, [pdfHighlight("a", "handsome,\nclever")])!;
    const marks = [...layer.children] as HTMLElement[];
    expect(marks.map((m) => m.style.top)).toEqual(["0%", "2.5%"]);
  });

  it("replaces the layer of the page, so a page drawn again never shows a highlight twice", () => {
    const { div } = page();
    const highlights = [pdfHighlight("a", "Woodhouse"), pdfHighlight("b", "rich")];
    drawPageHighlights(div, highlights);
    drawPageHighlights(div, highlights);
    drawPageHighlights(div, highlights);

    expect(div.querySelectorAll(`.${HIGHLIGHT_LAYER}`)).toHaveLength(1);
    expect(div.querySelectorAll("[data-highlight]")).toHaveLength(2);
  });

  it("removes the layer when the page has no highlight left", () => {
    const { div } = page();
    drawPageHighlights(div, [pdfHighlight("a", "Woodhouse")]);
    expect(drawPageHighlights(div, [])).toBeNull();
    expect(div.querySelector(`.${HIGHLIGHT_LAYER}`)).toBeNull();
  });

  it("draws nothing for a quote that is not on the page, without a text layer or while it is hidden", () => {
    const { div, textLayer } = page();
    expect(drawPageHighlights(div, [pdfHighlight("a", "Knightley")])).toBeNull();
    textLayer.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
    expect(drawPageHighlights(div, [pdfHighlight("a", "Woodhouse")])).toBeNull();
    textLayer.remove();
    expect(drawPageHighlights(div, [pdfHighlight("a", "Woodhouse")])).toBeNull();
    expect(div.querySelector(`.${HIGHLIGHT_LAYER}`)).toBeNull();
  });

  it("takes the place of a repeated quote from its prefix and suffix", () => {
    const div = document.createElement("div");
    div.innerHTML = '<div class="textLayer"><span>a rose is a rose</span></div>';
    document.body.replaceChildren(div);
    layout(div.querySelector<HTMLElement>(".textLayer")!);
    const second = pdfHighlight("a", "rose", { prefix: "is a ", suffix: "" });
    const mark = drawPageHighlights(div, [second])!.firstElementChild as HTMLElement;
    expect(mark.style.left).toBe(`${(60 / 400) * 100}%`);
  });
});

describe("highlightIdAt", () => {
  it("is the id of the drawn highlight under the point", () => {
    const { div } = page();
    const layer = drawPageHighlights(div, [pdfHighlight("a", "Woodhouse")])!;
    const mark = layer.firstElementChild as HTMLElement;
    mark.getBoundingClientRect = () => new DOMRect(125, 50, 45, 10);
    expect(highlightIdAt(document, 130, 55)).toBe("a");
    expect(highlightIdAt(document, 300, 55)).toBeNull();
  });
});

describe("anchorOf", () => {
  it("is the quote with its prefix and suffix; a missing one is empty", () => {
    expect(anchorOf(pdfHighlight("a", "q", { prefix: null, suffix: "s" }))).toEqual({
      quote: "q",
      prefix: "",
      suffix: "s",
    });
  });
});
