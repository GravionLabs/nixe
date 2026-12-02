import { compare as compareCfi } from "foliate-js/epubcfi.js";

import type { Highlight, HighlightKind } from "../file/backend";
import { splitFrontmatter } from "../markdown/frontmatter";

/**
 * The note with the highlights of a source (#826, docs/highlights.md): pure parts. The note holds
 * a generated block between two markers; only that block is ever rewritten.
 */

export const HIGHLIGHTS_START = "<!-- nixe:highlights:start -->";
export const HIGHLIGHTS_END = "<!-- nixe:highlights:end -->";

/** The `type` of a highlights note. */
export const HIGHLIGHTS_NOTE_TYPE = "highlights";
/** The property that names the source of a highlights note: `<root>:<path>`. */
export const HIGHLIGHTS_OF = "highlights_of";

/** The text of the passage link of a Markdown link. */
const LINK_TEXT = "Open passage";

/** Characters a file name cannot hold (as `file-ops.ts`), and the path separators. */
const INVALID_NAME_CHARS = /[\\/:*?"<>|#^[\]]/gu;

/** The file name stem of the note: `<source title> highlights`. */
export function highlightsNoteStem(title: string): string {
  const clean = title.replace(INVALID_NAME_CHARS, " ").replace(/\s+/gu, " ").trim();
  // A dot at the start would hide the note.
  const name = clean.replace(/^\.+/u, "").trim().slice(0, 120).trim();
  return `${name || "Untitled"} highlights`;
}

/** Where a highlight is on its page (#829): the index of its quote in the page text. */
export type PagePositions = ReadonlyMap<string, number>;

/** The place of a highlight on its page; one whose quote was not found comes after the others. */
function placeOnPage(h: Highlight, positions: PagePositions): number {
  return positions.get(h.id) ?? Number.MAX_SAFE_INTEGER;
}

/** The order in which a reader meets two highlights of the same source, per kind. */
const READING_ORDER: Record<
  HighlightKind,
  (a: Highlight, b: Highlight, positions: PagePositions) => number
> = {
  epub: (a, b) => {
    try {
      return compareCfi(a.cfi ?? "", b.cfi ?? "");
    } catch {
      return 0;
    }
  },
  pdf: (a, b, positions) =>
    (a.page ?? 0) - (b.page ?? 0) || placeOnPage(a, positions) - placeOnPage(b, positions),
  link: () => 0,
};

/**
 * The highlights in reading order, each once: by the anchor of their kind (a CFI for a book, the
 * page and the place on it for a PDF), then by creation (the id starts with the time).
 */
export function inReadingOrder(
  highlights: readonly Highlight[],
  positions: PagePositions = new Map(),
): Highlight[] {
  const once = [...new Map(highlights.map((h) => [h.id, h])).values()];
  return once.sort(
    (a, b) =>
      (a.kind === b.kind ? READING_ORDER[a.kind](a, b, positions) : 0) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/** Where the note lives and which root is the vault, for the passage links. */
export interface NotePlace {
  /** The name of the vault root (its folder name). */
  vaultRoot: string;
  /** The folder of the note, relative to the vault, with slashes; empty for the vault root. */
  folder: string;
}

/** `target` relative to `fromDir` (both relative to the same root, with slashes). */
function relativePath(fromDir: string, target: string): string {
  const base = fromDir ? fromDir.split("/") : [];
  const to = target.split("/");
  let common = 0;
  while (common < base.length && common < to.length - 1 && base[common] === to[common]) common++;
  return [...Array<string>(base.length - common).fill(".."), ...to.slice(common)].join("/");
}

/**
 * The passage link of a highlight (docs/highlights.md): a relative Markdown link inside the vault,
 * a wikilink `[[<root>:<path>#highlight=<id>]]` into another root.
 */
export function passageLink(highlight: Highlight, place: NotePlace): string {
  const fragment = `#highlight=${highlight.id}`;
  if (highlight.root !== place.vaultRoot) {
    return `[[${highlight.root}:${highlight.path}${fragment}]]`;
  }
  const rel = relativePath(place.folder, highlight.path)
    .split("/")
    // Parentheses too: an unbalanced one would end the link destination.
    .map((part) =>
      part === ".."
        ? part
        : encodeURIComponent(part).replace(/[()]/gu, (c) => (c === "(" ? "%28" : "%29")),
    )
    .join("/");
  return `[${LINK_TEXT}](${rel}${fragment})`;
}

/** A marker inside a quote or a comment would end the block early: it is written apart. */
function defuse(text: string): string {
  return text
    .replaceAll(HIGHLIGHTS_START, "<!-- nixe: highlights:start -->")
    .replaceAll(HIGHLIGHTS_END, "<!-- nixe: highlights:end -->");
}

/** The lines of text without trailing spaces and without leading and trailing empty lines. */
function lines(text: string): string[] {
  const all = defuse(text.replace(/\r\n?/gu, "\n"))
    .split("\n")
    .map((l) => l.trimEnd());
  while (all.length > 0 && all[0] === "") all.shift();
  while (all.length > 0 && all.at(-1) === "") all.pop();
  return all;
}

/** One highlight: its quote as a block quote, the passage link and the comment. */
function entry(highlight: Highlight, place: NotePlace): string {
  const quote = lines(highlight.quote).map((l) => (l ? `> ${l}` : ">"));
  const parts = [quote.join("\n"), passageLink(highlight, place)];
  const comment = lines(highlight.comment);
  if (comment.length > 0) parts.push(comment.join("\n"));
  return parts.join("\n\n");
}

/**
 * The generated block, markers included, for highlights in reading order. Without highlights the
 * block is empty: the two markers only.
 */
export function highlightsBlock(highlights: readonly Highlight[], place: NotePlace): string {
  if (highlights.length === 0) return `${HIGHLIGHTS_START}\n${HIGHLIGHTS_END}`;
  const body = highlights.map((h) => entry(h, place)).join("\n\n");
  return `${HIGHLIGHTS_START}\n\n${body}\n\n${HIGHLIGHTS_END}`;
}

/** A new highlights note of the source `key` (`<root>:<path>`) with the block. */
export function newHighlightsNote(key: string, block: string): string {
  return [
    "---",
    `type: ${HIGHLIGHTS_NOTE_TYPE}`,
    // A JSON string is a valid YAML scalar, also for a key with `: `, `#` or quotes.
    `${HIGHLIGHTS_OF}: ${JSON.stringify(key)}`,
    "---",
    "",
    block,
    "",
  ].join("\n");
}

/** True when `text` is the highlights note of the source `key`. */
export function isHighlightsNoteOf(text: string, key: string): boolean {
  const { data } = splitFrontmatter(text);
  return data["type"] === HIGHLIGHTS_NOTE_TYPE && data[HIGHLIGHTS_OF] === key;
}

/**
 * The span of the generated block: the last start marker when the next marker after it is the last
 * end marker. Null when the note has no complete last block (a marker was deleted).
 */
function blockSpan(text: string): { from: number; to: number } | null {
  const end = text.lastIndexOf(HIGHLIGHTS_END);
  const start = text.lastIndexOf(HIGHLIGHTS_START);
  if (start < 0 || end < start + HIGHLIGHTS_START.length) return null;
  // An end marker between them belongs to an older block whose end marker was deleted.
  if (text.lastIndexOf(HIGHLIGHTS_END, end - 1) > start) return null;
  return { from: start, to: end + HIGHLIGHTS_END.length };
}

/**
 * The note `text` with its generated block replaced by `block`; the text outside the block stays
 * byte for byte. A note without a complete block is never cut: the block is appended at the end
 * and `appended` is true. The block takes the line ending of the note.
 */
export function updateHighlightsNote(
  text: string,
  block: string,
): { text: string; appended: boolean } {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const written = eol === "\n" ? block : block.replaceAll("\n", eol);
  const span = blockSpan(text);
  if (span) {
    return { text: text.slice(0, span.from) + written + text.slice(span.to), appended: false };
  }
  const gap = text === "" ? "" : text.endsWith("\n") ? eol : eol + eol;
  return { text: `${text}${gap}${written}${eol}`, appended: true };
}
