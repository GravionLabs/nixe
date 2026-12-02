// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { findQuote } from "../highlights/text-quote";
import {
  contentParts,
  contentText,
  hasText,
  layerText,
  positionOnPage,
  rangeQuote,
  rangeSpan,
  spansOverlap,
} from "./pdf-highlights";

/** The items of `getTextContent()` of a page with two lines and a marked-content marker. */
const ITEMS = [
  { type: "beginMarkedContent" },
  { str: "Emma Woodhouse, ", hasEOL: false },
  { str: "handsome, clever,", hasEOL: true },
  { type: "endMarkedContent" },
  { str: "", hasEOL: true },
  { str: "and rich, with a comfortable home", hasEOL: false },
];

/** The text layer PDF.js draws from those items: a span per item, a `<br>` at the end of a line. */
function textLayer(): HTMLElement {
  const layer = document.createElement("div");
  layer.className = "textLayer";
  layer.innerHTML =
    '<span class="markedContent"><span>Emma Woodhouse, </span><span>handsome, clever,</span>' +
    '<br role="presentation"></span><br role="presentation">' +
    '<span>and rich, with a comfortable home</span><div class="endOfContent"></div>';
  document.body.replaceChildren(layer);
  return layer;
}

function select(start: Node, startOffset: number, end: Node, endOffset: number): Range {
  const range = document.createRange();
  range.setStart(start, startOffset);
  range.setEnd(end, endOffset);
  return range;
}

describe("page text", () => {
  it("is the same from the items of the page and from its text layer", () => {
    const fromItems = contentText(ITEMS);
    const fromLayer = layerText(textLayer());
    expect(fromLayer.model.text).toBe(fromItems.text);
    expect(fromItems.text).toBe(
      "Emma Woodhouse, handsome, clever,\nand rich, with a comfortable home",
    );
    expect(fromLayer.nodes.map((n) => n.data)).toEqual(
      contentParts(ITEMS).map((part) => part.text),
    );
  });

  it("skips the markers and the empty items; a line end starts a new line", () => {
    expect(contentParts(ITEMS).map((p) => p.group)).toEqual([0, 0, 2]);
  });

  it("knows a page without text: a scan", () => {
    expect(hasText(contentText([]))).toBe(false);
    expect(hasText(contentText([{ str: "  ", hasEOL: true }]))).toBe(false);
    expect(hasText(contentText(ITEMS))).toBe(true);
    const empty = document.createElement("div");
    expect(hasText(layerText(empty).model)).toBe(false);
  });
});

describe("rangeSpan and rangeQuote", () => {
  it("anchor a selection inside one span with the text around it", () => {
    const page = layerText(textLayer());
    const node = page.nodes[1]!;
    const range = select(node, 0, node, "handsome".length);
    expect(rangeQuote(page, range)).toEqual({
      quote: "handsome",
      prefix: "Emma Woodhouse, ",
      suffix: ", clever,\nand rich, with a comfo",
    });
  });

  it("anchor a selection across spans and lines", () => {
    const page = layerText(textLayer());
    const range = select(page.nodes[1]!, 10, page.nodes[2]!, 8);
    expect(rangeQuote(page, range)?.quote).toBe("clever,\nand rich");
  });

  it("count a range that ends at an element (a triple click, Select all) from the text around it", () => {
    const layer = textLayer();
    const page = layerText(layer);
    const all = document.createRange();
    all.selectNodeContents(layer);
    expect(rangeQuote(page, all)?.quote).toBe(page.model.text);
    const tail = select(page.nodes[2]!, 4, layer.querySelector(".endOfContent")!, 0);
    expect(rangeQuote(page, tail)?.quote).toBe("rich, with a comfortable home");
  });

  it("are null for a range without text", () => {
    const layer = textLayer();
    const page = layerText(layer);
    const node = page.nodes[0]!;
    expect(rangeSpan(page, select(node, 3, node, 3))).toBeNull();
    expect(rangeQuote(page, select(node, 4, node, 5))).toBeNull();
    const outside = document.createElement("p");
    outside.textContent = "elsewhere";
    document.body.append(outside);
    expect(rangeSpan(page, select(outside.firstChild!, 0, outside.firstChild!, 4))).toBeNull();
  });

  it("find the quote again in the same page text, also from the items", () => {
    const page = layerText(textLayer());
    const range = select(page.nodes[2]!, 0, page.nodes[2]!, 3);
    const anchor = rangeQuote(page, range)!;
    expect(findQuote(contentText(ITEMS).text, anchor)).toEqual(rangeSpan(page, range));
  });
});

describe("positionOnPage", () => {
  it("is the index of the quote in the page text; the prefix picks one of two places", () => {
    const model = contentText([{ str: "a rose is a rose is a rose", hasEOL: false }]);
    expect(positionOnPage(model, { quote: "rose", prefix: "is a ", suffix: "" })).toBe(12);
    expect(positionOnPage(model, { quote: "rose", prefix: "", suffix: " is" })).toBe(2);
    expect(positionOnPage(model, { quote: "tulip", prefix: "", suffix: "" })).toBeNull();
  });
});

describe("spansOverlap", () => {
  it("is true for shared text, not for spans that only touch", () => {
    expect(spansOverlap({ start: 0, end: 5 }, { start: 4, end: 8 })).toBe(true);
    expect(spansOverlap({ start: 0, end: 5 }, { start: 5, end: 8 })).toBe(false);
    expect(spansOverlap({ start: 2, end: 3 }, { start: 0, end: 8 })).toBe(true);
  });
});
