import { describe, expect, it } from "vitest";

import { QUOTE_CONTEXT, buildText, findQuote, quoteOf, slicesOf } from "./text-quote";

describe("buildText", () => {
  it("joins the parts of a block and puts each block on a line of its own", () => {
    const model = buildText([
      { text: "Emma ", group: 0 },
      { text: "Woodhouse", group: 0 },
      { text: ", handsome", group: 0 },
      { text: "\n", group: 1 },
      { text: "Second paragraph", group: 2 },
    ]);
    expect(model.text).toBe("Emma Woodhouse, handsome\nSecond paragraph");
  });

  it("makes every run of white space one space and keeps the offsets of each part", () => {
    const model = buildText([
      { text: "  a  b\n", group: 0 },
      { text: "c", group: 0 },
    ]);
    expect(model.text).toBe("a b c");
    // A dropped space has the index of the character after it.
    expect(model.offsets[0]).toEqual([0, 0, 0, 1, 2, 2, 3, 4]);
    expect(model.offsets[1]).toEqual([4, 5]);
  });

  it("turns the trailing space of a block into the line break", () => {
    expect(
      buildText([
        { text: "end ", group: 0 },
        { text: "next", group: 1 },
      ]).text,
    ).toBe("end\nnext");
  });
});

describe("quoteOf", () => {
  const text = `${"x".repeat(40)} the quote ${"y".repeat(40)}`;

  it("takes the span without white space at its ends and the context around it", () => {
    const start = text.indexOf(" the");
    const anchor = quoteOf(text, { start, end: start + 11 })!;
    expect(anchor.quote).toBe("the quote");
    expect(anchor.prefix).toHaveLength(QUOTE_CONTEXT);
    expect(anchor.prefix.endsWith("x ")).toBe(true);
    expect(anchor.suffix).toBe(` ${"y".repeat(QUOTE_CONTEXT - 1)}`);
  });

  it("gives a shorter context at the ends of the text and null for white space only", () => {
    expect(quoteOf("ab cd", { start: 0, end: 2 })).toEqual({
      quote: "ab",
      prefix: "",
      suffix: " cd",
    });
    expect(quoteOf("a   b", { start: 1, end: 4 })).toBeNull();
  });
});

describe("findQuote", () => {
  const text = "The cat sat. A dog ran. The cat slept. The cat sat again.";

  it("finds the one place of a quote", () => {
    expect(findQuote(text, { quote: "dog", prefix: "", suffix: "" })).toEqual({
      start: 15,
      end: 18,
    });
  });

  it("chooses the place of a repeated quote by its prefix and suffix", () => {
    const second = text.indexOf("The cat slept");
    expect(findQuote(text, { quote: "The cat", prefix: "A dog ran. ", suffix: " slept." })).toEqual(
      { start: second, end: second + 7 },
    );
    const third = text.lastIndexOf("The cat");
    expect(findQuote(text, { quote: "The cat", prefix: "slept. ", suffix: " sat again" })).toEqual({
      start: third,
      end: third + 7,
    });
    // Without context the first place.
    expect(findQuote(text, { quote: "The cat", prefix: "", suffix: "" })!.start).toBe(0);
  });

  it("finds nothing when the text changed", () => {
    expect(findQuote(text, { quote: "The bird", prefix: "", suffix: "" })).toBeNull();
    expect(findQuote(text, { quote: "  ", prefix: "", suffix: "" })).toBeNull();
  });

  it("matches a line break between blocks with a space", () => {
    expect(findQuote("one\ntwo three", { quote: "one two", prefix: "", suffix: "" })).toEqual({
      start: 0,
      end: 7,
    });
  });
});

describe("slicesOf", () => {
  it("gives the slice of each part a span covers, across parts and blocks", () => {
    const model = buildText([
      { text: "Hello ", group: 0 },
      { text: "bold", group: 0 },
      { text: " world", group: 0 },
      { text: "Next one", group: 1 },
    ]);
    expect(model.text).toBe("Hello bold world\nNext one");
    const start = model.text.indexOf("bold");
    const end = model.text.indexOf(" one");
    expect(slicesOf(model, { start, end })).toEqual([
      { part: 1, from: 0, to: 4 },
      { part: 2, from: 0, to: 6 },
      { part: 3, from: 0, to: 4 },
    ]);
  });

  it("leaves out the dropped white space at the ends", () => {
    const model = buildText([{ text: "a   b", group: 0 }]);
    expect(slicesOf(model, { start: 2, end: 3 })).toEqual([{ part: 0, from: 4, to: 5 }]);
  });
});
