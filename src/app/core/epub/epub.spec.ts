import { describe, expect, it } from "vitest";
import type { FoliateBook } from "foliate-js/view.js";

import { bookCss, bookTitle, flattenToc } from "./epub";

const book = (title: FoliateBook["metadata"]["title"]): FoliateBook => ({
  metadata: { title },
  sections: [],
});

describe("bookTitle", () => {
  it("takes a text title, trimmed", () => {
    expect(bookTitle(book("  Dune "), "dune")).toBe("Dune");
  });

  it("takes the first title of a map of languages", () => {
    expect(bookTitle(book({ en: "Dune", de: "Der Wüstenplanet" }), "dune")).toBe("Dune");
  });

  it("falls back for a missing or blank title", () => {
    expect(bookTitle(book(undefined), "dune")).toBe("dune");
    expect(bookTitle(book("  "), "dune")).toBe("dune");
    expect(bookTitle(book({ en: "" }), "dune")).toBe("dune");
  });
});

describe("flattenToc", () => {
  it("lists the chapters in reading order with their depth", () => {
    const rows = flattenToc([
      {
        label: "Part 1",
        href: "p1.xhtml",
        subitems: [{ label: "Chapter 1", href: "c1.xhtml" }],
      },
      { label: " ", href: "p2.xhtml" },
    ]);
    expect(rows).toEqual([
      { label: "Part 1", href: "p1.xhtml", depth: 0 },
      { label: "Chapter 1", href: "c1.xhtml", depth: 1 },
      { label: "p2.xhtml", href: "p2.xhtml", depth: 0 },
    ]);
  });

  it("is empty without a table of contents", () => {
    expect(flattenToc(undefined)).toEqual([]);
  });
});

describe("bookCss", () => {
  const tokens = {
    background: " #fffdf7",
    text: "#222222",
    link: "#aa0000",
    selection: "color-mix(in srgb, #aa0000 30%, transparent)",
  };
  const none = { background: "", text: "", link: "", selection: "" };

  it("takes the colors of the theme tokens", () => {
    const css = bookCss(tokens, false, 100);

    expect(css).toContain("html { color-scheme: light; background: #fffdf7; color: #222222;");
    expect(css).toContain("body { background: #fffdf7; color: #222222; }");
    expect(css).toContain("--theme-bg-color: #fffdf7;");
    expect(css).toContain("a:link, a:visited { color: #aa0000; }");
    expect(css).toContain(
      "::selection { background: color-mix(in srgb, #aa0000 30%, transparent); }",
    );
  });

  it("falls back to the colors of the light and the dark theme for an empty value", () => {
    const light = bookCss(none, false, 100);
    const dark = bookCss(none, true, 100);

    expect(light).toContain("color-scheme: light; background: #ffffff; color: #1f2328;");
    expect(light).toContain("color: #0b57d0");
    expect(light).toContain("::selection { background: rgb(11 87 208 / 30%); }");
    expect(dark).toContain("color-scheme: dark; background: #1e1f22; color: #dfe1e5;");
    expect(dark).toContain("color: #8ab4f8");
    expect(dark).toContain("::selection { background: rgb(138 180 248 / 30%); }");
  });

  it("falls back for the empty value only", () => {
    const css = bookCss({ ...tokens, link: "  " }, true, 100);

    expect(css).toContain("background: #fffdf7");
    expect(css).toContain("a:link, a:visited { color: #8ab4f8; }");
  });

  it("scales the text with the zoom", () => {
    expect(bookCss(none, false, 100)).toContain("font-size: 100% !important");
    expect(bookCss(none, false, 150)).toContain("font-size: 150% !important");
  });
});
