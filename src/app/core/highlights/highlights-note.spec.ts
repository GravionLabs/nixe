import { describe, expect, it } from "vitest";

import type { Highlight } from "../file/backend";
import {
  HIGHLIGHTS_END,
  HIGHLIGHTS_START,
  highlightsBlock,
  highlightsNoteStem,
  inReadingOrder,
  isHighlightsNoteOf,
  newHighlightsNote,
  passageLink,
  updateHighlightsNote,
} from "./highlights-note";

const KEY = "Notes:Books/Emma.epub";
const place = { vaultRoot: "Notes", folder: "" };

function hl(id: string, over: Partial<Highlight> = {}): Highlight {
  return {
    id,
    kind: "epub",
    root: "Notes",
    path: "Books/Emma.epub",
    created: "2026-12-02T11:15:00+01:00",
    cfi: null,
    url: null,
    page: null,
    prefix: null,
    suffix: null,
    quote: "Quote",
    comment: "",
    ...over,
  };
}

const first = hl("20261202T101500Z-000001", {
  cfi: "epubcfi(/6/4!/4/2,/1:0,/1:5)",
  quote: "Emma Woodhouse,\nhandsome",
  comment: "My comment",
});
const second = hl("20261201T090000Z-000002", {
  cfi: "epubcfi(/6/8!/4/2,/1:0,/1:9)",
  quote: "Second",
});
const third = hl("20261130T090000Z-000003", {
  cfi: "epubcfi(/6/8!/4/10,/1:3,/1:9)",
  quote: "Third",
  comment: "\nTwo\n\nparagraphs\n",
});

describe("highlights note composer (#826)", () => {
  it("names the note after the source, without characters a file name cannot hold", () => {
    expect(highlightsNoteStem("Emma")).toBe("Emma highlights");
    expect(highlightsNoteStem("Pride: and/Prejudice?")).toBe("Pride and Prejudice highlights");
    expect(highlightsNoteStem(".hidden")).toBe("hidden highlights");
    expect(highlightsNoteStem("  ")).toBe("Untitled highlights");
  });

  it("orders book highlights by their CFI, not by when they were made, each once", () => {
    const ordered = inReadingOrder([third, second, first, second]);
    expect(ordered.map((h) => h.id)).toEqual([first.id, second.id, third.id]);
  });

  it("orders PDF highlights by page, then by creation", () => {
    const a = hl("20261202T000000Z-00000a", { kind: "pdf", page: 3 });
    const b = hl("20261201T000000Z-00000b", { kind: "pdf", page: 1 });
    const c = hl("20261130T000000Z-00000c", { kind: "pdf", page: 3 });
    expect(inReadingOrder([a, b, c]).map((h) => h.id)).toEqual([b.id, c.id, a.id]);
  });

  it("orders the PDF highlights of a page by their place on it (#829)", () => {
    const a = hl("20261202T000000Z-00000a", { kind: "pdf", page: 1 });
    const b = hl("20261201T000000Z-00000b", { kind: "pdf", page: 1 });
    const c = hl("20261130T000000Z-00000c", { kind: "pdf", page: 1 });
    const d = hl("20261129T000000Z-00000d", { kind: "pdf", page: 2 });
    // `c` was not found on its page: after the others of the page, before the next page.
    const positions = new Map([
      [a.id, 5],
      [b.id, 40],
      [d.id, 0],
    ]);
    expect(inReadingOrder([d, c, b, a], positions).map((h) => h.id)).toEqual([
      a.id,
      b.id,
      c.id,
      d.id,
    ]);
  });

  it("links a passage relatively inside the vault and by wikilink into another root", () => {
    expect(passageLink(first, place)).toBe(`[Open passage](Books/Emma.epub#highlight=${first.id})`);
    expect(passageLink(first, { vaultRoot: "Notes", folder: "Reading/Highlights" })).toBe(
      `[Open passage](../../Books/Emma.epub#highlight=${first.id})`,
    );
    expect(passageLink(hl(first.id, { path: "My Books/Emma (1.epub" }), place)).toBe(
      `[Open passage](My%20Books/Emma%20%281.epub#highlight=${first.id})`,
    );
    expect(passageLink(hl(first.id, { root: "Library" }), place)).toBe(
      `[[Library:Books/Emma.epub#highlight=${first.id}]]`,
    );
  });

  it("writes each highlight as a block quote, the passage link and the comment", () => {
    expect(highlightsBlock([first, third], place)).toBe(
      [
        HIGHLIGHTS_START,
        "",
        "> Emma Woodhouse,",
        "> handsome",
        "",
        `[Open passage](Books/Emma.epub#highlight=${first.id})`,
        "",
        "My comment",
        "",
        "> Third",
        "",
        `[Open passage](Books/Emma.epub#highlight=${third.id})`,
        "",
        "Two",
        "",
        "paragraphs",
        "",
        HIGHLIGHTS_END,
      ].join("\n"),
    );
  });

  it("writes an empty block without highlights", () => {
    expect(highlightsBlock([], place)).toBe(`${HIGHLIGHTS_START}\n${HIGHLIGHTS_END}`);
  });

  it("writes a marker inside a quote or a comment apart, so it cannot end the block", () => {
    const tricky = hl(first.id, { quote: HIGHLIGHTS_END, comment: HIGHLIGHTS_START });
    const block = highlightsBlock([tricky], place);
    expect(block.indexOf(HIGHLIGHTS_END)).toBe(block.length - HIGHLIGHTS_END.length);
    expect(block.lastIndexOf(HIGHLIGHTS_START)).toBe(0);
  });

  it("writes a new note with its type and source and finds it by them", () => {
    const text = newHighlightsNote(KEY, highlightsBlock([], place));
    expect(text).toBe(
      `---\ntype: highlights\nhighlights_of: "${KEY}"\n---\n\n${HIGHLIGHTS_START}\n${HIGHLIGHTS_END}\n`,
    );
    expect(isHighlightsNoteOf(text, KEY)).toBe(true);
    expect(isHighlightsNoteOf(text, "Notes:Books/Other.epub")).toBe(false);
    expect(isHighlightsNoteOf(text.replace("type: highlights", "type: note"), KEY)).toBe(false);
    expect(isHighlightsNoteOf("no frontmatter", KEY)).toBe(false);
  });

  it("replaces only the block; the text around it stays byte for byte", () => {
    const before = `---\ntype: highlights\nhighlights_of: "${KEY}"\nrating: 5\n---\n\n# Mine\n\nIntro  \n\n`;
    const after = "\n\n## Thoughts\n\nMy own text\n";
    const old = highlightsBlock([first], place);
    const block = highlightsBlock([second, third], place);
    const result = updateHighlightsNote(before + old + after, block);
    expect(result).toEqual({ text: before + block + after, appended: false });
  });

  it("leaves the note unchanged when the highlights are unchanged", () => {
    const text = `Before\n${highlightsBlock([first, second], place)}\nAfter\n`;
    const block = highlightsBlock(inReadingOrder([second, first]), place);
    expect(updateHighlightsNote(text, block)).toEqual({ text, appended: false });
  });

  it("keeps the line endings of a note written with CRLF", () => {
    const text = `A\r\n${HIGHLIGHTS_START}\r\n${HIGHLIGHTS_END}\r\nB\r\n`;
    const block = highlightsBlock([second], place);
    const result = updateHighlightsNote(text, block).text;
    expect(result.startsWith("A\r\n")).toBe(true);
    expect(result.endsWith(`${HIGHLIGHTS_END}\r\nB\r\n`)).toBe(true);
    expect(result.replaceAll("\r\n", "")).not.toContain("\n");
  });

  it("never cuts a note whose end marker was deleted: a new block is appended", () => {
    const text = `Top\n${HIGHLIGHTS_START}\n\n> Old\n\nMine below\n`;
    const block = highlightsBlock([second], place);
    expect(updateHighlightsNote(text, block)).toEqual({
      text: `${text}\n${block}\n`,
      appended: true,
    });
    // The appended block is the one the next run replaces.
    const next = updateHighlightsNote(`${text}\n${block}\n`, highlightsBlock([third], place));
    expect(next).toEqual({
      text: `${text}\n${highlightsBlock([third], place)}\n`,
      appended: false,
    });
  });

  it("never cuts a note whose start marker was deleted: a new block is appended", () => {
    const text = `Top\n\n> Old\n\n${HIGHLIGHTS_END}\nMine`;
    const block = highlightsBlock([], place);
    expect(updateHighlightsNote(text, block)).toEqual({
      text: `${text}\n\n${block}\n`,
      appended: true,
    });
  });

  it("appends when the last block lost a marker, even if an older block is complete", () => {
    const old = highlightsBlock([first], place);
    const text = `${old}\nMine\n\n> Old\n\n${HIGHLIGHTS_END}\n`;
    expect(updateHighlightsNote(text, highlightsBlock([], place)).appended).toBe(true);
  });

  it("appends to a note without any marker", () => {
    expect(updateHighlightsNote("", highlightsBlock([], place))).toEqual({
      text: `${HIGHLIGHTS_START}\n${HIGHLIGHTS_END}\n`,
      appended: true,
    });
  });
});
