// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { FoliateBook } from "foliate-js/view.js";

import {
  bookCss,
  bookLayout,
  bookTitle,
  keepBackgroundImages,
  rangesOverlap,
  textBounds,
  tocPath,
  tocTree,
  visibleToc,
} from "./epub";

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

describe("bookLayout", () => {
  const padding = { x: " 40px ", top: "32px" };

  it("sets the flow last, after the attributes it lays out with", () => {
    expect(Object.keys(bookLayout("paginated", 800, padding)).at(-1)).toBe("flow");
  });

  it("gives foliate-js the padding as a share of the stage", () => {
    expect(bookLayout("paginated", 800, padding)["gap"]).toBe("5.000%");
    // Scrolled: foliate-js pads by gap / (1 - gap) of the width.
    const gap = parseFloat(bookLayout("scrolled", 760, padding)["gap"]) / 100;
    expect((gap / (1 - gap)) * 760).toBeCloseTo(40, 1);
  });

  it("leaves room for the text on a very narrow stage", () => {
    expect(bookLayout("paginated", 100, padding)["gap"]).toBe("20.000%");
  });

  it("sets no gap for a stage that is not shown", () => {
    expect(bookLayout("paginated", 0, padding)).not.toHaveProperty("gap");
  });

  it("reads rem, and takes the padding of a note for a value it cannot read", () => {
    expect(bookLayout("paginated", 800, { x: "2rem", top: ".5rem" }, 20)).toMatchObject({
      gap: "5.000%",
      margin: "10px",
    });
    expect(bookLayout("paginated", 800, { x: "", top: "calc(1px + 1em)" })).toMatchObject({
      gap: "5.000%",
      margin: "32px",
    });
  });
});

describe("tocTree", () => {
  const items = [
    { label: "Part 1", href: "p1.xhtml", subitems: [{ label: "Chapter 1", href: "p1.xhtml" }] },
    { label: " ", href: "p2.xhtml" },
  ];

  it("numbers the entries in reading order with their depth", () => {
    const [part, blank] = tocTree(items);

    expect(part).toMatchObject({ id: 0, label: "Part 1", depth: 0, item: items[0] });
    expect(part.children).toMatchObject([{ id: 1, label: "Chapter 1", depth: 1, children: [] }]);
    expect(blank).toMatchObject({ id: 2, label: "p2.xhtml", depth: 0, children: [] });
  });

  it("is empty without a table of contents", () => {
    expect(tocTree(undefined)).toEqual([]);
  });

  it("leaves out the children of a folded entry", () => {
    const tree = tocTree(items);

    expect(visibleToc(tree, new Set()).map((n) => n.id)).toEqual([0, 1, 2]);
    expect(visibleToc(tree, new Set([0])).map((n) => n.id)).toEqual([0, 2]);
  });

  it("finds the path to the entry itself before another one with its href", () => {
    const tree = tocTree(items);

    expect(tocPath(tree, items[0].subitems![0])).toEqual([0, 1]);
    expect(tocPath(tree, { href: "p1.xhtml" })).toEqual([0]);
    expect(tocPath(tree, { href: "p2.xhtml" })).toEqual([2]);
  });

  it("finds no path without an entry", () => {
    const tree = tocTree(items);

    expect(tocPath(tree, undefined)).toEqual([]);
    expect(tocPath(tree, { href: "other.xhtml" })).toEqual([]);
  });
});

describe("bookCss", () => {
  it("sets no margin or padding of the book (#1401)", () => {
    const css = bookCss({ background: "", text: "", link: "", selection: "" }, false, 100);

    expect(css).not.toMatch(/margin|padding/);
  });

  const tokens = {
    background: " #fffdf7",
    text: "#222222",
    link: "#aa0000",
    selection: "color-mix(in srgb, #aa0000 30%, transparent)",
  };
  const none = { background: "", text: "", link: "", selection: "" };

  it("takes the colors of the theme tokens", () => {
    const css = bookCss(tokens, false, 100);

    expect(css).toContain(
      "html { color-scheme: light; background: #fffdf7; color: #222222 !important;",
    );
    expect(css).toContain("body { background: #fffdf7; color: #222222 !important; }");
    expect(css).toContain("--theme-bg-color: #fffdf7;");
    expect(css).toContain("a:any-link:not(#_, svg *) { color: #aa0000 !important; }");
    expect(css).toContain(
      "::selection { background: color-mix(in srgb, #aa0000 30%, transparent); }",
    );
  });

  it("falls back to the colors of the light and the dark theme for an empty value", () => {
    const light = bookCss(none, false, 100);
    const dark = bookCss(none, true, 100);

    expect(light).toContain("color-scheme: light; background: #ffffff; color: #1f2328 !important;");
    expect(light).toContain("color: #0b57d0");
    expect(light).toContain("::selection { background: rgb(11 87 208 / 30%); }");
    expect(dark).toContain("color-scheme: dark; background: #1e1f22; color: #dfe1e5 !important;");
    expect(dark).toContain("color: #8ab4f8");
    expect(dark).toContain("::selection { background: rgb(138 180 248 / 30%); }");
  });

  it("falls back for the empty value only", () => {
    const css = bookCss({ ...tokens, link: "  " }, true, 100);

    expect(css).toContain("background: #fffdf7");
    expect(css).toContain("a:any-link:not(#_, svg *) { color: #8ab4f8 !important; }");
  });

  describe("on the text of a book", () => {
    /** The elements of `markup` that a rule of the CSS with `declaration` selects. */
    const selected = (declaration: string, markup: string): string[] => {
      const doc = new DOMParser().parseFromString(`<body>${markup}</body>`, "text/html");
      const rule = bookCss(none, false, 100)
        .split("\n")
        .find((line) => line.trim().startsWith("body *") && line.includes(declaration));
      const selector = rule!.split("{")[0]!.trim();
      return [...doc.querySelectorAll(selector)].map((element) => element.id);
    };
    const markup = `
      <h1 id="h1"><span id="span" style="color: red">a</span></h1>
      <p id="p"><a id="link" href="#x"><em id="em">b</em></a><a id="anchor">c</a></p>
      <table id="table"><tbody id="tbody"><tr id="tr"><td id="td"><b id="b">d</b></td></tr></tbody></table>
      <img id="img" alt="" /><svg id="svg"><text id="text">e</text></svg>
      <div id="picture" data-nixe-keep-colors=""><i id="i">f</i></div>`;

    it("inherits the text color, but not in links, images, SVG and elements with a background image", () => {
      expect(selected("color: inherit !important", markup)).toEqual([
        "h1",
        "span",
        "p",
        "em",
        "anchor",
        "table",
        "tbody",
        "tr",
        "td",
        "b",
        "i",
      ]);
    });

    it("takes the background color away, but not from tables, images, SVG and background images", () => {
      expect(selected("background-color: transparent !important", markup)).toEqual([
        "h1",
        "span",
        "p",
        "link",
        "em",
        "anchor",
        "b",
        "i",
      ]);
    });

    it("keeps the fonts, sizes and weights of the book", () => {
      expect(bookCss(none, false, 100)).not.toMatch(/font-(family|weight|style)|font:/);
    });
  });

  it("scales the text with the zoom", () => {
    expect(bookCss(none, false, 100)).toContain("font-size: 100% !important");
    expect(bookCss(none, false, 150)).toContain("font-size: 150% !important");
  });
});

describe("keepBackgroundImages", () => {
  it("marks the elements with a background image, from a style attribute or a style element", () => {
    const frame = document.body.appendChild(document.createElement("iframe"));
    const doc = frame.contentDocument!;
    doc.head.innerHTML = "<style>.paper { background-image: url(paper.png); }</style>";
    doc.body.innerHTML = `
      <div id="class" class="paper"></div>
      <div id="inline" style="background-image: linear-gradient(red, blue)"></div>
      <p id="color" style="background-color: red"></p>
      <p id="plain"></p>`;

    keepBackgroundImages(doc);

    const marked = [...doc.querySelectorAll("[data-nixe-keep-colors]")].map((e) => e.id);
    expect(marked).toEqual(["class", "inline"]);
    frame.remove();
  });

  it("does nothing for a document without a window", () => {
    const doc = new DOMParser().parseFromString("<p>a</p>", "text/html");

    expect(() => keepBackgroundImages(doc)).not.toThrow();
  });
});

describe("rangesOverlap", () => {
  function ranges(): (start: number, end: number) => Range {
    document.body.innerHTML = "<p>Emma Woodhouse, handsome, clever, and rich</p>";
    const text = document.body.querySelector("p")!.firstChild!;
    return (start, end) => {
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, end);
      return range;
    };
  }

  it("is true for ranges that share text, in either order and nested", () => {
    const at = ranges();
    expect(rangesOverlap(at(0, 10), at(5, 20))).toBe(true);
    expect(rangesOverlap(at(5, 20), at(0, 10))).toBe(true);
    expect(rangesOverlap(at(6, 8), at(0, 20))).toBe(true);
    expect(rangesOverlap(at(0, 20), at(6, 8))).toBe(true);
  });

  it("is false for ranges that only touch or lie apart", () => {
    const at = ranges();
    expect(rangesOverlap(at(0, 5), at(5, 10))).toBe(false);
    expect(rangesOverlap(at(5, 10), at(0, 5))).toBe(false);
    expect(rangesOverlap(at(0, 4), at(10, 20))).toBe(false);
  });
});

describe("textBounds", () => {
  function setup() {
    document.body.innerHTML = "<section><h1>Title</h1><p>One <em>two</em> three</p></section>";
    const p = document.querySelector("p")!;
    const h1 = document.querySelector("h1")!;
    const describe = (r: Range) => [
      r.startContainer.textContent,
      r.startOffset,
      r.endContainer.textContent,
      r.endOffset,
      r.toString(),
    ];
    return { p, h1, describe };
  }

  it("moves element ends into the first and last text node, as Select all gives them", () => {
    const { p, describe } = setup();
    const range = document.createRange();
    range.selectNodeContents(p);
    expect(describe(textBounds(range))).toEqual(["One ", 0, " three", 6, "One two three"]);
  });

  it("drops a text node the range only touches at its edge", () => {
    const { p, h1, describe } = setup();
    const range = document.createRange();
    // From the end of the title to the start of the paragraph's first text: a triple click.
    range.setStart(h1.firstChild!, 5);
    range.setEnd(p.firstChild!, 4);
    expect(describe(textBounds(range))).toEqual(["One ", 0, "One ", 4, "One "]);
  });

  it("keeps a range that has its ends in text already", () => {
    const { p, describe } = setup();
    const range = document.createRange();
    range.setStart(p.firstChild!, 1);
    range.setEnd(p.lastChild!, 3);
    expect(describe(textBounds(range))).toEqual(["One ", 1, " three", 3, "ne two th"]);
  });

  it("keeps a range without text", () => {
    document.body.innerHTML = "<div><img></div>";
    const range = document.createRange();
    range.selectNodeContents(document.querySelector("div")!);
    expect(textBounds(range)).toBe(range);
  });
});
