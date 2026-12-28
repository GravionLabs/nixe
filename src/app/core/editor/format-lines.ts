/**
 * The lines the formatting commands (`format-core.ts`) work on: their block markers, the paragraph
 * each belongs to, code blocks, and which of them the selections touch. Pure.
 */
import { frontmatterEnd } from "../fold/fold-core";

export interface Line {
  from: number;
  text: string;
  /** The lines of its paragraph: emphasis marks pair across them. */
  paragraph: Line[];
  /** A fence or a line of its code block: emphasis marks would be text there. */
  code: boolean;
}

/** The parts of a line before its text; every part may be empty. */
export interface Prefix {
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

export function prefixOf(line: string): Prefix {
  const [, quote = "", indent = "", marker = "", box = "", heading = ""] = PREFIX.exec(line)!;
  return { quote, indent, marker, box, heading };
}

export function contentStart(line: string): number {
  return PREFIX.exec(line)![0].length;
}

/** Backticks with another backtick behind them are inline code. */
const FENCE = /^[ \t]*(`{3,}(?!.*`)|~{3,})/;
/** A table row, a thematic break or the underline of a setext heading. */
const ALONE = /^[ \t]*(?:\||(?:=+|-+)[ \t]*$|([-*_])(?:[ \t]*\1){2,}[ \t]*$)/;

export const quoteDepth = (prefix: Prefix) => prefix.quote.replace(/[^>]/g, "").length;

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
export function selectedLines(text: string, ranges: readonly TextRange[]): Line[][] {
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
