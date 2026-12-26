/**
 * The formatting commands as changes of the Markdown text: bold, italic, headings, lists, tasks and
 * quotes, and the inserts of a link, wikilink, callout, table and code block. Pure, without
 * CodeMirror (the editor is a lazy chunk). Lines are separated by `\n`; frontmatter lines are never
 * changed.
 */
import { frontmatterEnd } from "../fold/fold-core";

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

/** The commands that insert a construct at the cursor or around the selection. */
export type InsertAction = "link" | "wikilink" | "callout" | "table" | "code-block";

export type FormatAction =
  | InsertAction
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
  /** The lines of its paragraph: emphasis marks pair across them. */
  paragraph: Line[];
  /** A fence or a line of its code block: emphasis marks would be text there. */
  code: boolean;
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

/** Backticks with another backtick behind them are inline code. */
const FENCE = /^[ \t]*(`{3,}(?!.*`)|~{3,})/;
/** A table row, a thematic break or the underline of a setext heading. */
const ALONE = /^[ \t]*(?:\||(?:=+|-+)[ \t]*$|([-*_])(?:[ \t]*\1){2,}[ \t]*$)/;

const quoteDepth = (prefix: Prefix) => prefix.quote.replace(/[^>]/g, "").length;

/** Whether the line goes on with the paragraph before it. */
function continues(paragraph: Line[], line: string): boolean {
  const first = prefixOf(paragraph[0]!.text);
  const last = paragraph.at(-1)!.text;
  const p = prefixOf(line);
  const rest = line.slice(p.quote.length);
  const lastRest = last.slice(prefixOf(last).quote.length);
  if (rest.trim() === "" || lastRest.trim() === "" || prefixOf(last).heading) return false;
  if (p.marker || p.heading || ALONE.test(rest) || ALONE.test(lastRest)) return false;
  // A quote line without its `>` still belongs to the quoted paragraph; a deeper one does not.
  return p.quote === "" || quoteDepth(p) === quoteDepth(first);
}

interface Fence {
  mark: string;
  depth: number;
}

/** The fence that `line` opens, also behind a quote or list marker. */
function fenceOpened(line: string): Fence | null {
  const p = prefixOf(line);
  const body = line.slice(p.quote.length + p.indent.length + p.marker.length);
  const mark = FENCE.exec(body)?.[1];
  return mark ? { mark, depth: quoteDepth(p) } : null;
}

function closesFence({ mark, depth }: Fence, line: string): boolean {
  const body = depth > 0 ? line.slice(prefixOf(line).quote.length) : line;
  const found = FENCE.exec(body)?.[1];
  return !!found?.startsWith(mark) && body.trim() === found;
}

/** A selection as offsets; a cursor has `from === to`. */
export interface TextRange {
  from: number;
  to: number;
}

/**
 * The lines each of the selections touches, without frontmatter; the selections are ordered and do
 * not overlap. A selection ending at a line start leaves that line out.
 */
function selectedLines(text: string, ranges: readonly TextRange[]): Line[][] {
  const all = text.split("\n");
  const first = frontmatterEnd(all) ?? 0;
  const found: Line[][] = ranges.map(() => []);
  const end = ranges.at(-1)!.to;
  // The first selection that does not lie before the line.
  let next = 0;
  let paragraph: Line[] = [];
  let fence: Fence | null = null;
  let start = 0;
  for (let i = 0; i < all.length; i++) {
    const line = all[i]!;
    if (i >= first) {
      // The end of a quote also ends a code block in it.
      if (fence && quoteDepth(prefixOf(line)) < fence.depth) fence = null;
      const opened: Fence | null = fence ? null : fenceOpened(line);
      // A fence and the lines of its code block stand each for itself.
      const code = fence !== null || opened !== null;
      if (opened) fence = opened;
      else if (fence && closesFence(fence, line)) fence = null;
      if (code || paragraph.length === 0 || !continues(paragraph, line)) paragraph = [];
      const entry: Line = { from: start, text: line, paragraph, code };
      paragraph.push(entry);
      if (code) paragraph = [];
      while (next < ranges.length && ranges[next]!.to < start) next++;
      for (let r = next; r < ranges.length && ranges[r]!.from <= start + line.length; r++) {
        const { from, to } = ranges[r]!;
        if ((from === to || to > start) && start <= to) found[r]!.push(entry);
      }
      // The paragraph of the last touched line may go on behind the selection.
      if (start > end && entry.paragraph.length === 1) break;
    }
    start += line.length + 1;
  }
  return found;
}

// Bold and italic

/** A pair of emphasis marks; offsets are those of the text. */
interface Span {
  kind: InlineAction;
  openFrom: number;
  openTo: number;
  closeFrom: number;
  closeTo: number;
}

/** The inline formats of a paragraph. */
interface Inline {
  spans: Span[];
  /** The code spans with their backticks: marks inside are text, so they go around the whole span. */
  codes: [number, number][];
}

const WORD_CHAR = /[\p{L}\p{M}\p{N}]/u;

const PUNCTUATION = /[\p{P}\p{S}]/u;

/** What a delimiter run can do, as CommonMark reads its neighbors (left and right flanking). */
function flanking(char: string, before: string, after: string) {
  const flanks = (inner: string, outer: string) =>
    !/\s/.test(inner) && (!PUNCTUATION.test(inner) || /\s/.test(outer) || PUNCTUATION.test(outer));
  const left = flanks(after, before);
  const right = flanks(before, after);
  return {
    opens: left && (char === "*" || !right || PUNCTUATION.test(before)),
    closes: right && (char === "*" || !left || PUNCTUATION.test(after)),
  };
}

/** An escaped character, a code span, or a run of backticks that opens none. */
const ESCAPE_OR_CODE = /\\[!-/:-@[-`{-~]|(`+)(?!`)([^]+?(?<!`)\1(?!`))?/g;

/** The emphasis and the code spans of a paragraph. */
function inlineOf(paragraph: Line[]): Inline {
  const offset = paragraph[0]!.from;
  const codes: Inline["codes"] = [];
  // Block markers, code spans and escaped characters hold no marks.
  const masked = paragraph
    .map(({ text }) => " ".repeat(contentStart(text)) + text.slice(contentStart(text)))
    .join("\n")
    .replace(ESCAPE_OR_CODE, (found, ticks?: string, rest?: string, at = 0) => {
      if (!ticks) return "..";
      if (rest) codes.push([offset + at, offset + at + found.length]);
      return found.replace(/[^`\n]/g, "x");
    });
  const spans: Span[] = [];
  const open: {
    char: string;
    from: number;
    left: number;
    length: number;
    strict: ReturnType<typeof flanking>;
  }[] = [];
  const runs = [...masked.matchAll(/\*+|_+/g)];
  const flankingOf = ({ 0: found, index }: RegExpExecArray) =>
    flanking(found[0]!, masked[index - 1] ?? " ", masked[index + found.length] ?? " ");
  for (const [i, run] of runs.entries()) {
    const char = run[0][0]!;
    const length = run[0].length;
    let from = run.index;
    let left = length;
    const before = masked[from - 1] ?? " ";
    const after = masked[from + left] ?? " ";
    // `_` inside a word is part of the word.
    const opens = !/\s/.test(after) && !(char === "_" && WORD_CHAR.test(before));
    const closes = !/\s/.test(before) && !(char === "_" && WORD_CHAR.test(after));
    const strict = flankingOf(run);
    const both = strict.opens && strict.closes;
    while (closes && left > 0) {
      let at = open.length - 1;
      // CommonMark's rule of three: such a pair does not match, as the lone `*` in `**5*3**`.
      const threes = (o: (typeof open)[number]) =>
        (both || (o.strict.opens && o.strict.closes)) &&
        (o.length + length) % 3 === 0 &&
        (o.length % 3 !== 0 || length % 3 !== 0);
      // The `*` of `(*Dune*)` opens a pair of its own: it takes no star of the `**` around it.
      const opensOwn = (o: (typeof open)[number]) =>
        o.length !== length &&
        strict.opens &&
        !strict.closes &&
        runs.slice(i + 1).some((r) => r[0] === run[0] && flankingOf(r).closes);
      const skips = (o: (typeof open)[number]) => o.char !== char || threes(o) || opensOwn(o);
      while (at >= 0 && skips(open[at]!)) at--;
      if (at < 0) break;
      const opener = open[at]!;
      const width = left >= 2 && opener.left >= 2 ? 2 : 1;
      opener.left -= width;
      const openFrom = offset + opener.from + opener.left;
      spans.push({
        kind: width === 2 ? "bold" : "italic",
        openFrom,
        openTo: openFrom + width,
        closeFrom: offset + from,
        closeTo: offset + from + width,
      });
      from += width;
      left -= width;
      open.length = opener.left > 0 ? at + 1 : at;
    }
    if (opens && left > 0) open.push({ char, from, left, length, strict });
  }
  return { spans, codes };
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

/**
 * `[a, b)` with the spans of `kind` that touch it, also with only other marks between: a second
 * pair right against the first would not be read as two.
 */
function joinTouching(spans: Span[], kind: InlineAction, a: number, b: number): [number, number] {
  for (let at: number | undefined = a; at !== undefined;) {
    const p: number = at;
    const closed = spans.find((s) => s.closeTo === p);
    if (closed?.kind === kind) return joinTouching(spans, kind, closed.openFrom, b);
    at = closed?.closeFrom ?? spans.find((s) => s.openTo === p)?.openFrom;
  }
  for (let at: number | undefined = b; at !== undefined;) {
    const p: number = at;
    const opened = spans.find((s) => s.openFrom === p);
    if (opened?.kind === kind) return joinTouching(spans, kind, a, opened.closeTo);
    at = opened?.openTo ?? spans.find((s) => s.closeFrom === p)?.closeTo;
  }
  return [a, b];
}

/** What marks of `kind` around `[from, to)` have to enclose. */
function wrapRange(
  { spans, codes }: Inline,
  kind: InlineAction,
  from: number,
  to: number,
): [number, number] {
  let [a, b] = trimMarks(spans, from, to);
  // A span that is only partly selected is taken whole: marks must not cross, nor be inside code.
  for (let grown = true; grown;) {
    const [start, end] = joinTouching(spans, kind, a, b);
    grown = start < a || end > b;
    [a, b] = [start, end];
    for (const s of spans) {
      const apart = b <= s.openFrom || s.closeTo <= a;
      const inside = s.openTo <= a && b <= s.closeFrom;
      const around = a <= s.openFrom && s.closeTo <= b;
      if (apart || inside || around) continue;
      [a, b] = [Math.min(a, s.openFrom), Math.max(b, s.closeTo)];
      grown = true;
    }
    for (const [start, end] of codes) {
      if (b <= start || end <= a || (a <= start && end <= b)) continue;
      [a, b] = [Math.min(a, start), Math.max(b, end)];
      grown = true;
    }
  }
  return [a, b];
}

/** Marks around `[a, b)`; marks of the same kind inside are taken into them. */
function wrap(spans: Span[], kind: InlineAction, [a, b]: [number, number]): Edit[] {
  const mark = kind === "bold" ? "**" : "*";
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

/** What a cursor means: one on emphasis marks counts for the text inside, one in code for all of it. */
function cursorTarget(line: Line, { spans, codes }: Inline, cursor: number) {
  // A cursor in front of the text of a list, heading or quote line counts for its start.
  let at = Math.max(cursor, line.from + contentStart(line.text));
  for (let moved = true; moved;) {
    moved = false;
    for (const s of spans) {
      if (at >= s.openFrom && at < s.openTo) [at, moved] = [s.openTo, true];
      else if (at > s.closeFrom && at <= s.closeTo) [at, moved] = [s.closeFrom, true];
    }
  }
  const code = codes.find(([start, end]) => start < at && at < end);
  if (code) return { at, word: code };
  const found = wordAt(line.text, at - line.from);
  const word: [number, number] | null = found && [line.from + found[0], line.from + found[1]];
  return { at, word };
}

/** The selected part of each line that has text and is no code, without block markers and outer blanks. */
function segments(lines: Line[], from: number, to: number) {
  return lines.flatMap(({ from: start, text, paragraph, code }) => {
    if (code) return [];
    let a = Math.max(from - start, contentStart(text));
    let b = Math.min(to - start, text.length);
    while (a < b && /\s/.test(text[a]!)) a++;
    while (b > a && /\s/.test(text[b - 1]!)) b--;
    return a < b ? [{ inline: inlineOf(paragraph), a: start + a, b: start + b }] : [];
  });
}

/** What one cursor or one line of a selection asks of a bold or italic command. */
type InlineTarget =
  /** It has the format: these edits take it back. */
  | { remove: Edit[] }
  /** It has not: marks go around `range`. */
  | { spans: Span[]; range: [number, number] }
  /** It has not, and there is no word: an empty pair goes around the cursor. */
  | { pair: Edit[] };

function cursorEdits(
  line: Line,
  from: number,
  kind: InlineAction,
): { at: number; target: InlineTarget } {
  const inline = inlineOf(line.paragraph);
  const { spans } = inline;
  const { at, word } = cursorTarget(line, inline, from);
  const span = enclosing(spans, kind, ...(word ?? [at, at]));
  if (span) return { at, target: { remove: removeSpan(span) } };
  if (word) return { at, target: { spans, range: wrapRange(inline, kind, ...word) } };
  // An empty pair around the cursor, as the command inserted it before.
  const stars = Math.min(
    /\**$/.exec(line.text.slice(0, at - line.from))![0].length,
    /^\**/.exec(line.text.slice(at - line.from))![0].length,
  );
  const width = kind === "bold" ? 2 : 1;
  if (kind === "bold" ? stars >= 2 : stars % 2 === 1) {
    return {
      at,
      target: {
        remove: [
          { from: at - width, to: at, insert: "" },
          { from: at, to: at + width, insert: "" },
        ],
      },
    };
  }
  const mark = "*".repeat(width);
  return {
    at,
    target: {
      pair: [
        { from: at, to: at, insert: mark },
        { from: at, to: at, insert: mark, stays: true },
      ],
    },
  };
}

/** Ordered and without repeats: two cursors in one word ask for the same edit. */
function distinct<T extends Edit>(edits: T[]): T[] {
  const seen = new Map(edits.map((e) => [`${e.from} ${e.to} ${e.stays} ${e.insert}`, e]));
  const out: T[] = [];
  for (const e of [...seen.values()].sort((x, y) => x.from - y.from || x.to - y.to)) {
    if (out.length === 0 || e.from >= out.at(-1)!.to) out.push(e);
  }
  return out;
}

/**
 * The command takes the format back when every selection has it, else it gives it to those without.
 * `cursors` says for each selection that is a cursor where it counts as standing.
 */
function inlineEdits(
  lines: Line[][],
  ranges: readonly TextRange[],
  kind: InlineAction,
): { edits: Edit[]; cursors: (number | undefined)[] } {
  const cursors: (number | undefined)[] = [];
  const targets = ranges.flatMap(({ from, to }, i): InlineTarget[] => {
    if (from === to) {
      const line = lines[i]![0];
      if (!line || line.code) return [];
      const { at, target } = cursorEdits(line, from, kind);
      if ("pair" in target) cursors[i] = at;
      return [target];
    }
    return segments(lines[i]!, from, to).map(({ inline, a, b }) => {
      const span = enclosing(inline.spans, kind, a, b);
      return span
        ? { remove: removeSpan(span) }
        : { spans: inline.spans, range: wrapRange(inline, kind, a, b) };
    });
  });

  if (targets.every((t) => "remove" in t)) {
    return { edits: distinct(targets.flatMap((t) => t.remove)), cursors: [] };
  }
  // Ranges that overlap or touch, as of two words of one span, get one pair.
  const wraps: { spans: Span[]; range: [number, number] }[] = [];
  const found = targets.flatMap((t) => ("range" in t ? [t] : []));
  for (const { spans, range } of found.sort((x, y) => x.range[0] - y.range[0])) {
    let [a, b] = range;
    while (wraps.length > 0 && a <= wraps.at(-1)!.range[1]) {
      const other = wraps.pop()!.range;
      [a, b] = [Math.min(a, other[0]), Math.max(b, other[1])];
    }
    wraps.push({ spans, range: [a, b] });
  }
  const edits = [
    ...wraps.flatMap(({ spans, range }) => wrap(spans, kind, range)),
    ...targets.flatMap((t) => ("pair" in t ? t.pair : [])),
  ];
  return { edits: distinct(edits), cursors };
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

function blockEdits(lines: Line[][], action: FormatAction): Edit[] {
  // A line with several selections is changed once.
  const byStart = new Map(
    lines.flatMap((l) => blockLines(l, action)).map((line) => [line.from, line]),
  );
  const targets = [...byStart.values()].sort((a, b) => a.from - b.from);
  const remove = action !== "heading-none" && targets.every((l) => hasBlockFormat(l.text, action));
  return targets.flatMap((line) => blockEdit(line, action, remove) ?? []);
}

// Inserts

/** Where the text behind the frontmatter starts; one past the end when no line break follows it. */
function bodyStart(text: string): number {
  const lines = text.split("\n");
  const end = frontmatterEnd(lines) ?? 0;
  return lines.slice(0, end).reduce((at, line) => at + line.length + 1, 0);
}

/** Puts `insert` over `[from, to]`, or below the frontmatter when the selection starts in it. */
export function belowFrontmatter(
  text: string,
  from: number,
  to: number,
  insert: string,
): FormatChange {
  const body = bodyStart(text);
  if (from >= body) return { from, to, insert };
  const at = Math.min(body, text.length);
  // A note that ends with its frontmatter gets a line break first.
  return { from: at, to: Math.max(at, to), insert: body > at ? `\n${insert}` : insert };
}

/** One replaced range, and the selection inside the new text, counted from its start. */
interface Insertion extends FormatChange {
  select: [number, number];
}

function inlineInsert(
  text: string,
  from: number,
  to: number,
  action: "link" | "wikilink",
): Insertion {
  // Blanks at the ends of the selection stay outside.
  const raw = text.slice(from, to);
  if (raw.trim()) {
    from += raw.length - raw.trimStart().length;
    to -= raw.length - raw.trimEnd().length;
  }
  const chosen = text.slice(from, to);
  const put = (insert: string, a: number, b = a): Insertion => ({
    from,
    to,
    insert,
    select: [a, b],
  });
  if (action === "wikilink") return put(`[[${chosen}]]`, 2, 2 + chosen.length);
  if (/^https?:\/\/\S+$/i.test(chosen)) return put(`[](${chosen})`, 1);
  const insert = `[${chosen}](url)`;
  return chosen ? put(insert, chosen.length + 3, chosen.length + 6) : put(insert, 1);
}

const TABLE = ["|  |  |", "| --- | --- |", "|  |  |"];

/**
 * A construct of whole lines. A callout and a code block take the selected lines; a table goes below
 * them. Without a selection it takes the empty line of the cursor, else it goes below that line.
 */
function blockInsert(
  text: string,
  from: number,
  to: number,
  action: "callout" | "table" | "code-block",
): Insertion {
  const lineEnd = (at: number) => {
    const found = text.indexOf("\n", at);
    return found < 0 ? text.length : found;
  };
  const selection = from < to;
  // A selection that ends at a line start leaves that line out.
  let start = text.slice(0, from).lastIndexOf("\n") + 1;
  const end = lineEnd(selection && text[to - 1] === "\n" ? to - 1 : to);
  const chosen = text.slice(start, end);
  const blank = chosen.trim() === "";
  const takes = blank || (selection && action !== "table");
  const content = takes && !blank ? chosen.split("\n") : [""];
  if (!takes) start = end;

  let block: string[];
  // The selection inside the block.
  let select: [number, number];
  if (action === "table") {
    block = TABLE;
    select = [2, 2];
  } else if (action === "callout") {
    block = [
      "> [!note]",
      ...content.map((line) => (line || content.length === 1 ? `> ${line}` : ">")),
    ];
    const length = block.join("\n").length;
    select = [length, length];
  } else {
    const inner = content.map((line) => /^[ \t]*(`{3,})/.exec(line)?.[1]!.length ?? 0);
    const fence = "`".repeat(Math.max(3, ...inner.map((n) => n + 1)));
    block = [fence, ...content, fence];
    select = [fence.length + 1, fence.length + 1 + content.join("\n").length];
  }

  // A blank line separates the block from its neighbors: else a callout joins a quote above it or
  // takes the paragraph below into itself.
  let lead = "";
  if (!takes) lead = "\n\n";
  else if (start > 0) {
    const above = text.slice(0, start - 1);
    if (above.slice(above.lastIndexOf("\n") + 1).trim() !== "") lead = "\n";
  }
  const below = end < text.length ? text.slice(end + 1, lineEnd(end + 1)) : "";
  const tail = below.trim() === "" ? "" : "\n";
  return {
    from: start,
    to: end,
    insert: lead + block.join("\n") + tail,
    select: [lead.length + select[0], lead.length + select[1]],
  };
}

function insertResult(text: string, from: number, to: number, action: InsertAction): FormatResult {
  // Nothing goes into the frontmatter; a note that ends with it gets a line break first.
  const body = bodyStart(text);
  const pad = body > text.length;
  const target = pad ? `${text}\n` : text;
  const a = Math.max(from, body);
  const b = Math.max(to, body);
  const found =
    action === "link" || action === "wikilink"
      ? inlineInsert(target, a, b, action)
      : blockInsert(target, a, b, action);
  const { select, ...change } = found;
  const selection = { from: change.from + select[0], to: change.from + select[1] };
  if (pad) {
    change.from = change.to = text.length;
    change.insert = `\n${change.insert}`;
  }
  return { changes: [change], selection };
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

/** A link or wikilink around each of several selections. */
function insertResults(
  text: string,
  ranges: readonly TextRange[],
  action: "link" | "wikilink",
): { changes: FormatChange[]; selections: TextRange[] } {
  const changes: FormatChange[] = [];
  const selections: TextRange[] = [];
  let shift = 0;
  for (const { from, to } of ranges) {
    const result = insertResult(text, from, to, action);
    const change = result.changes[0]!;
    // Selections in the frontmatter all end up below it: one construct goes there.
    const last = changes.at(-1);
    if (last && (change.from < last.to || change.from === last.from)) continue;
    changes.push(change);
    selections.push({ from: result.selection.from + shift, to: result.selection.to + shift });
    shift += change.insert.length - (change.to - change.from);
  }
  return { changes, selections };
}

/** True for a command that works with one selection only: it inserts a construct of whole lines. */
export function needsOneSelection(action: FormatAction): boolean {
  return action === "callout" || action === "table" || action === "code-block";
}

/**
 * The changes of `action` on every selection (ordered, not overlapping); a command that needs one
 * selection changes nothing with several. `selections` is in the coordinates of the new text.
 */
export function applyFormats(
  text: string,
  ranges: readonly TextRange[],
  action: FormatAction,
): { changes: FormatChange[]; selections: TextRange[] } {
  if (ranges.length > 1 && needsOneSelection(action))
    return { changes: [], selections: [...ranges] };
  switch (action) {
    case "link":
    case "wikilink":
      if (ranges.length > 1) return insertResults(text, ranges, action);
    // falls through
    case "callout":
    case "table":
    case "code-block": {
      const { changes, selection } = insertResult(text, ranges[0]!.from, ranges[0]!.to, action);
      return { changes, selections: [selection] };
    }
  }
  const lines = selectedLines(text, ranges);
  const { edits, cursors } =
    action === "bold" || action === "italic"
      ? inlineEdits(lines, ranges, action)
      : { edits: blockEdits(lines, action), cursors: [] };
  return {
    changes: edits.map(({ from, to, insert }) => ({ from, to, insert })),
    selections: ranges.map(({ from, to }, i) => {
      const at = cursors[i];
      return {
        from: mapPosition(edits, at ?? from),
        to: mapPosition(edits, at ?? to),
      };
    }),
  };
}

/** The changes of `action` on the selection `[from, to]` (or the cursor, when both are equal). */
export function applyFormat(
  text: string,
  from: number,
  to: number,
  action: FormatAction,
): FormatResult {
  const { changes, selections } = applyFormats(text, [{ from, to }], action);
  return { changes, selection: selections[0]! };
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

/** The formats every selection (or place of a cursor) has: what a command would take back. */
export function activeFormats(text: string, ranges: readonly TextRange[]): Set<FormatAction> {
  const lines = selectedLines(text, ranges);
  const active = new Set<FormatAction>();
  for (const action of TOGGLES) {
    const targets = lines.flatMap((l) => blockLines(l, action));
    if (targets.length > 0 && targets.every((l) => hasBlockFormat(l.text, action))) {
      active.add(action);
    }
  }
  for (const kind of ["bold", "italic"] as const) {
    const parts = ranges.flatMap(({ from, to }, i) => {
      if (from !== to) return segments(lines[i]!, from, to);
      return lines[i]!.slice(0, 1).flatMap((line) => {
        if (line.code) return [];
        const inline = inlineOf(line.paragraph);
        const { at, word } = cursorTarget(line, inline, from);
        const [a, b] = word ?? [at, at];
        return [{ inline, a, b }];
      });
    });
    if (parts.length > 0 && parts.every((p) => enclosing(p.inline.spans, kind, p.a, p.b))) {
      active.add(kind);
    }
  }
  return active;
}
