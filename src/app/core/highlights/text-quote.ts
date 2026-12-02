/**
 * The text quote anchor of a highlight in rendered text (#827, ADR 0015): the quote with about 32
 * characters of the text before and after it. No framework or DOM imports: it works on the text
 * parts of a rendered view, as the find bar does (`find-core.ts`).
 */

import type { TextPart } from "../find/find-core";

/** How many characters of context the anchor keeps before and after the quote. */
export const QUOTE_CONTEXT = 32;

/** A text quote anchor: the quote and the text just before (`prefix`) and after (`suffix`) it. */
export interface TextQuote {
  quote: string;
  prefix: string;
  suffix: string;
}

/** A span of the text of a `TextModel`, `end` exclusive. */
export interface TextSpan {
  start: number;
  end: number;
}

/**
 * The text of the parts as a reader sees it: every run of white space is one space, and two blocks
 * (parts of another `group`) are apart by one line break. `offsets[p][k]` is the index in `text`
 * at which character `k` of part `p` starts (the end of the part for `k` = its length); a white space
 * character that was dropped has the index of the character after it.
 */
export interface TextModel {
  text: string;
  offsets: number[][];
}

const SPACE = /\s/u;

/** The text model of the parts (see `TextModel`). */
export function buildText(parts: readonly TextPart[]): TextModel {
  let text = "";
  const offsets: number[][] = [];
  let group: number | null = null;
  for (const part of parts) {
    if (group !== null && part.group !== group && text !== "") {
      // A new block: its text starts on a new line, also after a trailing space.
      if (text.endsWith(" ")) text = `${text.slice(0, -1)}\n`;
      else if (!text.endsWith("\n")) text += "\n";
    }
    group = part.group;
    const at: number[] = [];
    for (const char of part.text.split("")) {
      at.push(text.length);
      if (!SPACE.test(char)) text += char;
      else if (text !== "" && !SPACE.test(text.at(-1)!)) text += " ";
    }
    at.push(text.length);
    offsets.push(at);
  }
  // White space at the end is no text; the offsets after it are past the end.
  return { text: text.trimEnd(), offsets };
}

/** The anchor of the span of `text`, without white space at its ends; null for an empty span. */
export function quoteOf(text: string, span: TextSpan, context = QUOTE_CONTEXT): TextQuote | null {
  let { start, end } = span;
  while (start < end && SPACE.test(text[start]!)) start++;
  while (end > start && SPACE.test(text[end - 1]!)) end--;
  if (start >= end) return null;
  return {
    quote: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - context), start),
    suffix: text.slice(end, end + context),
  };
}

/** White space as one space, so a line break between two blocks matches a space and the other way round. */
function flat(text: string): string {
  return text.replace(/\s+/gu, " ");
}

/** How many characters `a` and `b` share at their ends (`fromEnd`) or starts. */
function shared(a: string, b: string, fromEnd: boolean): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && (fromEnd ? a[a.length - 1 - i] === b[b.length - 1 - i] : a[i] === b[i])) i++;
  return i;
}

/**
 * The span of the anchor in `text`: of all places of the quote, the one whose text before and after
 * it matches the prefix and the suffix best; the first on a tie. Null when the quote is not in the
 * text (it changed).
 */
export function findQuote(text: string, anchor: TextQuote): TextSpan | null {
  const quote = flat(anchor.quote).trim();
  if (!quote) return null;
  // The model has one space or one line break per run of white space, so the indices stay the same.
  const haystack = flat(text);
  const prefix = flat(anchor.prefix);
  const suffix = flat(anchor.suffix);
  let best: TextSpan | null = null;
  let bestScore = -1;
  for (let at = haystack.indexOf(quote); at >= 0; at = haystack.indexOf(quote, at + 1)) {
    const end = at + quote.length;
    const score =
      shared(haystack.slice(Math.max(0, at - prefix.length), at), prefix, true) +
      shared(haystack.slice(end, end + suffix.length), suffix, false);
    if (score > bestScore) {
      best = { start: at, end };
      bestScore = score;
    }
  }
  return best;
}

/** The slice of one part that a span covers. */
export interface PartSlice {
  part: number;
  from: number;
  to: number;
}

/**
 * The slices of the parts that a span of the model text covers, in order; dropped white space at
 * the ends of a slice is left out.
 */
export function slicesOf(model: TextModel, span: TextSpan): PartSlice[] {
  const slices: PartSlice[] = [];
  model.offsets.forEach((at, part) => {
    let from = -1;
    let to = -1;
    for (let k = 0; k < at.length - 1; k++) {
      // A character that is in the text (not dropped) and inside the span.
      const kept = at[k + 1]! > at[k]!;
      if (kept && at[k]! >= span.start && at[k]! < span.end) {
        if (from < 0) from = k;
        to = k + 1;
      }
    }
    if (from >= 0) slices.push({ part, from, to });
  });
  return slices;
}
