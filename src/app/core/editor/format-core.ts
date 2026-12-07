/**
 * The formatting commands as changes of the Markdown text: bold, italic, headings, lists, tasks and
 * quotes. Pure, without CodeMirror (the editor is a lazy chunk). Lines are separated by `\n`;
 * frontmatter lines are never changed.
 */
import { frontmatterEnd } from "../fold/fold-core";

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

export type FormatAction =
  | "bold"
  | "italic"
  | `heading-${HeadingLevel}`
  | "heading-none"
  | "bullet-list"
  | "task"
  | "quote";

type InlineAction = "bold" | "italic";

export interface FormatChange {
  from: number;
  to: number;
  insert: string;
}

export interface FormatResult {
  /** In the coordinates of the old text, ordered and not overlapping. */
  changes: FormatChange[];
  /** The same text as before, in the coordinates of the new text. */
  selection: { from: number; to: number };
}

/** A change and where a position at the point of an insertion goes: before it or after it. */
interface Edit extends FormatChange {
  stays?: boolean;
}

interface Line {
  from: number;
  text: string;
}

/** The parts of a line before its text; every part may be empty. */
interface Prefix {
  quote: string;
  indent: string;
  /** `-`, `*`, `+` or an ordered number, with the blanks after it. */
  marker: string;
  /** `[ ]` or `[x]` with the blanks after it. */
  box: string;
  /** The `#` of a heading with the blanks after them. */
  heading: string;
}

const PREFIX =
  /^((?: {0,3}>[ \t]?)*)([ \t]*)(?:((?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$))(\[[ xX]\](?:[ \t]+|$))?)?(#{1,6}(?:[ \t]+|$))?/;

function prefixOf(line: string): Prefix {
  const [, quote = "", indent = "", marker = "", box = "", heading = ""] = PREFIX.exec(line)!;
  return { quote, indent, marker, box, heading };
}

function contentStart(line: string): number {
  return PREFIX.exec(line)![0].length;
}

/** The lines the selection touches, without frontmatter. A selection ending at a line start leaves that line out. */
function selectedLines(text: string, from: number, to: number): Line[] {
  const all = text.split("\n");
  const first = frontmatterEnd(all) ?? 0;
  const lines: Line[] = [];
  let start = 0;
  for (let i = 0; i < all.length && start <= to; i++) {
    const line = all[i]!;
    const touched = from <= start + line.length && (to > start || from === to);
    if (i >= first && touched) lines.push({ from: start, text: line });
    start += line.length + 1;
  }
  return lines;
}

// Bold and italic

/** A pair of emphasis marks of one line; offsets are those of the line. */
interface Span {
  kind: InlineAction;
  openFrom: number;
  openTo: number;
  closeFrom: number;
  closeTo: number;
}

const WORD_CHAR = /[\p{L}\p{M}\p{N}]/u;

function emphasisSpans(line: string): Span[] {
  // Code spans and escaped characters hold no marks.
  const masked = line
    .replace(/\\./g, "xx")
    .replace(/(`+)(?!`).+?(?<!`)\1(?!`)/g, (code) => "x".repeat(code.length));
  const spans: Span[] = [];
  const open: { char: string; from: number; left: number }[] = [];
  const runs = /\*+|_+/g;
  runs.lastIndex = contentStart(line);
  for (let run = runs.exec(masked); run; run = runs.exec(masked)) {
    const char = run[0][0]!;
    let from = run.index;
    let left = run[0].length;
    const before = masked[from - 1] ?? " ";
    const after = masked[from + left] ?? " ";
    // `_` inside a word is part of the word.
    const opens = !/\s/.test(after) && !(char === "_" && WORD_CHAR.test(before));
    const closes = !/\s/.test(before) && !(char === "_" && WORD_CHAR.test(after));
    while (closes && left > 0) {
      let at = open.length - 1;
      while (at >= 0 && open[at]!.char !== char) at--;
      if (at < 0) break;
      const opener = open[at]!;
      const width = left >= 2 && opener.left >= 2 ? 2 : 1;
      opener.left -= width;
      spans.push({
        kind: width === 2 ? "bold" : "italic",
        openFrom: opener.from + opener.left,
        openTo: opener.from + opener.left + width,
        closeFrom: from,
        closeTo: from + width,
      });
      from += width;
      left -= width;
      open.length = opener.left > 0 ? at + 1 : at;
    }
    if (opens && left > 0) open.push({ char, from, left });
  }
  return spans;
}

/** `[from, to)` without the emphasis marks at its ends. */
function trimMarks(spans: Span[], from: number, to: number): [number, number] {
  const marks = spans.flatMap((s) => [
    [s.openFrom, s.openTo],
    [s.closeFrom, s.closeTo],
  ]);
  for (let moved = true; moved && from < to;) {
    moved = false;
    for (const [a, b] of marks) {
      if (from >= a! && from < b!) [from, moved] = [b!, true];
      if (to > a! && to <= b!) [to, moved] = [a!, true];
    }
  }
  return [from, Math.max(from, to)];
}

/** The innermost span of `kind` whose text holds the whole of `[from, to]`. */
function enclosing(spans: Span[], kind: InlineAction, from: number, to: number): Span | undefined {
  const [a, b] = trimMarks(spans, from, to);
  return spans
    .filter((s) => s.kind === kind && s.openTo <= a && b <= s.closeFrom)
    .sort((x, y) => y.openFrom - x.openFrom)[0];
}

function removeSpan(span: Span): Edit[] {
  return [
    { from: span.openFrom, to: span.openTo, insert: "" },
    { from: span.closeFrom, to: span.closeTo, insert: "" },
  ];
}

/** Marks around `[from, to)`; marks of the same kind inside are taken into them. */
function wrap(spans: Span[], kind: InlineAction, from: number, to: number): Edit[] {
  const mark = kind === "bold" ? "**" : "*";
  let [a, b] = trimMarks(spans, from, to);
  // A span that is only partly selected is taken whole: marks must not cross.
  for (let grown = true; grown;) {
    grown = false;
    for (const s of spans) {
      const apart = b <= s.openFrom || s.closeTo <= a;
      const inside = s.openTo <= a && b <= s.closeFrom;
      const around = a <= s.openFrom && s.closeTo <= b;
      if (apart || inside || around) continue;
      [a, b] = [Math.min(a, s.openFrom), Math.max(b, s.closeTo)];
      grown = true;
    }
  }
  const inner = spans
    .filter((s) => s.kind === kind && a <= s.openFrom && s.closeTo <= b)
    .flatMap(removeSpan)
    .sort((x, y) => x.from - y.from);
  return [
    { from: a, to: a, insert: mark },
    ...inner,
    { from: b, to: b, insert: mark, stays: true },
  ];
}

/** The word that holds or touches `at`; null when there is none. */
function wordAt(line: string, at: number): [number, number] | null {
  for (const m of line.matchAll(/[\p{L}\p{M}\p{N}_]+(?:['’-][\p{L}\p{M}\p{N}_]+)*/gu)) {
    if (m.index <= at && at <= m.index + m[0].length) return [m.index, m.index + m[0].length];
  }
  return null;
}

/** What a cursor at `at` of the line means: a cursor on emphasis marks counts for the text inside. */
function cursorTarget(line: string, spans: Span[], at: number) {
  for (let moved = true; moved;) {
    moved = false;
    for (const s of spans) {
      if (at >= s.openFrom && at < s.openTo) [at, moved] = [s.openTo, true];
      else if (at > s.closeFrom && at <= s.closeTo) [at, moved] = [s.closeFrom, true];
    }
  }
  return { at, word: wordAt(line, at) };
}

/** The selected part of each line that has text, without block markers and outer blanks. */
function segments(lines: Line[], from: number, to: number) {
  return lines.flatMap(({ from: start, text }) => {
    let a = Math.max(from - start, contentStart(text));
    let b = Math.min(to - start, text.length);
    while (a < b && /\s/.test(text[a]!)) a++;
    while (b > a && /\s/.test(text[b - 1]!)) b--;
    return a < b ? [{ start, spans: emphasisSpans(text), a, b }] : [];
  });
}

interface InlineResult {
  edits: Edit[];
  /** Where the cursor goes, when mapping it through the edits would not do. */
  cursor?: number;
}

function inlineEdits(lines: Line[], from: number, to: number, kind: InlineAction): InlineResult {
  const shifted = (start: number, edits: Edit[]) =>
    edits.map((e) => ({ ...e, from: e.from + start, to: e.to + start }));

  if (from === to) {
    const line = lines[0];
    if (!line) return { edits: [] };
    const { from: start, text } = line;
    const spans = emphasisSpans(text);
    // A cursor in front of the text of a list, heading or quote line counts for its start.
    const { at, word } = cursorTarget(text, spans, Math.max(from - start, contentStart(text)));
    const span = enclosing(spans, kind, ...(word ?? [at, at]));
    if (span) return { edits: shifted(start, removeSpan(span)) };
    if (word) return { edits: shifted(start, wrap(spans, kind, ...word)) };
    // An empty pair around the cursor, as the command inserted it before.
    const stars = Math.min(
      /\**$/.exec(text.slice(0, at))![0].length,
      /^\**/.exec(text.slice(at))![0].length,
    );
    const width = kind === "bold" ? 2 : 1;
    if (kind === "bold" ? stars >= 2 : stars % 2 === 1) {
      return {
        edits: shifted(start, [
          { from: at - width, to: at, insert: "" },
          { from: at, to: at + width, insert: "" },
        ]),
      };
    }
    const mark = "*".repeat(width);
    return {
      edits: shifted(start, [
        { from: at, to: at, insert: mark },
        { from: at, to: at, insert: mark, stays: true },
      ]),
      cursor: start + at + width,
    };
  }

  const parts = segments(lines, from, to).map((part) => ({
    ...part,
    span: enclosing(part.spans, kind, part.a, part.b),
  }));
  const remove = parts.every((p) => p.span);
  const edits = parts.flatMap((p) => {
    if (remove) return shifted(p.start, removeSpan(p.span!));
    return p.span ? [] : shifted(p.start, wrap(p.spans, kind, p.a, p.b));
  });
  return { edits };
}

// Headings, lists and quotes

/** The lines a block command acts on: those with text, or the only line for a heading. */
function blockLines(lines: Line[], action: FormatAction): Line[] {
  if (action.startsWith("heading") && lines.length === 1) return lines;
  return lines.filter(({ text }) => {
    if (action === "quote") return text.trim() !== "";
    return text.slice(prefixOf(text).quote.length).trim() !== "";
  });
}

function hasBlockFormat(line: string, action: FormatAction): boolean {
  const p = prefixOf(line);
  if (action === "quote") return p.quote !== "";
  if (action === "task") return p.box !== "";
  if (action === "bullet-list") return /^[-*+]/.test(p.marker) && p.box === "";
  return p.heading.trimEnd().length === Number(action.slice("heading-".length));
}

function blockEdit(line: Line, action: FormatAction, remove: boolean): Edit | null {
  const { from, text } = line;
  const p = prefixOf(text);
  const replace = (at: number, length: number, insert: string): Edit => ({
    from: from + at,
    to: from + at + length,
    insert,
  });
  if (action === "quote") {
    if (!remove) return p.quote ? null : replace(0, 0, "> ");
    const first = /^( {0,3})(>[ \t]?)/.exec(text)!;
    return replace(first[1]!.length, first[2]!.length, "");
  }
  const indentAt = p.quote.length;
  const markerAt = indentAt + p.indent.length;
  if (action.startsWith("heading")) {
    const headingAt = markerAt + p.marker.length + p.box.length;
    if (remove || action === "heading-none") {
      return p.heading ? replace(headingAt, p.heading.length, "") : null;
    }
    const hashes = `${"#".repeat(Number(action.slice("heading-".length)))} `;
    // A heading takes the place of a list marker and of the indentation.
    const length = headingAt + p.heading.length - indentAt;
    return text.slice(indentAt, indentAt + length) === hashes
      ? null
      : replace(indentAt, length, hashes);
  }
  const marker = p.marker.length + p.box.length;
  if (remove) return replace(markerAt, marker, "");
  if (hasBlockFormat(text, action)) return null;
  const bullet = /^[-*+]/.test(p.marker) ? `${p.marker.trimEnd()} ` : "- ";
  return replace(markerAt, marker, action === "task" ? `${bullet}[ ] ` : bullet);
}

function blockEdits(lines: Line[], action: FormatAction): Edit[] {
  const targets = blockLines(lines, action);
  const remove = action !== "heading-none" && targets.every((l) => hasBlockFormat(l.text, action));
  return targets.flatMap((line) => blockEdit(line, action, remove) ?? []);
}

// Result

/** Where `at` lands after the edits. */
function mapPosition(edits: Edit[], at: number): number {
  let shift = 0;
  for (const e of edits) {
    if (at < e.from) break;
    if (e.from === e.to) {
      if (at === e.from && e.stays) continue;
    } else if (at < e.to) {
      // Inside replaced text: behind the new one; at its start it stays there.
      return e.from + shift + (at === e.from ? 0 : e.insert.length);
    }
    shift += e.insert.length - (e.to - e.from);
  }
  return at + shift;
}

/** The changes of `action` on the selection `[from, to]` (or the cursor, when both are equal). */
export function applyFormat(
  text: string,
  from: number,
  to: number,
  action: FormatAction,
): FormatResult {
  const lines = selectedLines(text, from, to);
  const { edits, cursor }: InlineResult =
    action === "bold" || action === "italic"
      ? inlineEdits(lines, from, to, action)
      : { edits: blockEdits(lines, action) };
  return {
    changes: edits.map(({ from, to, insert }) => ({ from, to, insert })),
    selection: {
      from: cursor ?? mapPosition(edits, from),
      to: cursor ?? mapPosition(edits, to),
    },
  };
}

const TOGGLES: readonly FormatAction[] = [
  "heading-1",
  "heading-2",
  "heading-3",
  "heading-4",
  "heading-5",
  "heading-6",
  "bullet-list",
  "task",
  "quote",
];

/** The formats the whole selection (or the place of the cursor) has: what a command would take back. */
export function activeFormats(text: string, from: number, to: number): Set<FormatAction> {
  const lines = selectedLines(text, from, to);
  const active = new Set<FormatAction>();
  for (const action of TOGGLES) {
    const targets = blockLines(lines, action);
    if (targets.length > 0 && targets.every((l) => hasBlockFormat(l.text, action))) {
      active.add(action);
    }
  }
  for (const kind of ["bold", "italic"] as const) {
    let parts = segments(lines, from, to);
    if (from === to) {
      parts = lines.slice(0, 1).map(({ from: start, text }) => {
        const spans = emphasisSpans(text);
        const { at, word } = cursorTarget(text, spans, Math.max(from - start, contentStart(text)));
        const [a, b] = word ?? [at, at];
        return { start, spans, a, b };
      });
    }
    if (parts.length > 0 && parts.every((p) => enclosing(p.spans, kind, p.a, p.b))) {
      active.add(kind);
    }
  }
  return active;
}
