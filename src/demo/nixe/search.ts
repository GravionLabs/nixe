// The search of the demo backend: the rules of the core (src-tauri/src/index/query.rs) over the
// text of the notes. No ranking: the hits keep the order of the notes.
import type { SearchExpr, SearchTerm } from "../../app/core/index/search-query";
import {
  parseSearchQuery,
  satisfies,
  searchedExpr,
  searchTerms,
} from "../../app/core/index/search-query";
import { frontmatterOf, valueMatches } from "./properties";

export const MAX_HITS = 50;

export interface DemoNote {
  path: string;
  title: string;
  text: string;
}

interface Word {
  text: string;
  start: number;
  end: number;
}

/** A word as the index compares it: lower-case and without diacritics. */
const fold = (text: string): string => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

const words = (text: string): Word[] =>
  [...text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)].map((m) => ({
    text: fold(m[0]),
    start: m.index,
    end: m.index + m[0].length,
  }));

/** Where `term` occurs: its words in a row, the last one of a bare word also as a prefix. */
function ranges(haystack: Word[], term: SearchTerm): [number, number][] {
  const wanted = words(term.text).map((w) => w.text);
  const last = wanted.length - 1;
  if (last < 0) return [];
  return haystack.flatMap((first, i): [number, number][] => {
    const found = wanted.every((w, j) => {
      const at = haystack[i + j]?.text;
      return at !== undefined && (j === last && !term.phrase ? at.startsWith(w) : at === w);
    });
    return found ? [[first.start, haystack[i + last]!.end]] : [];
  });
}

const HEADING = /^ {0,3}#{1,6}[ \t]+(?!#+[ \t]*$)\S/u;

/**
 * The sections of a note as line numbers: the text before the first heading and each heading with
 * the lines up to the next one; the frontmatter is in none. A `#` line in a fence is no heading
 * (the core also knows fences in quotes and lists).
 */
function sections(text: string): number[][] {
  const lines = text.split("\n");
  const first = /^---\n[\s\S]*?\n(?:---|\.\.\.)(?:\n|$)/u.exec(text)?.[0].split("\n").length ?? 1;
  const out: number[][] = [[]];
  let fence = "";
  for (let i = first - 1; i < lines.length; i++) {
    const marker = /^ {0,3}(`{3,}|~{3,})/u.exec(lines[i]!)?.[1] ?? "";
    if (fence) {
      if (marker.startsWith(fence) && lines[i]!.trim() === marker) fence = "";
    } else if (marker) {
      fence = marker;
    } else if (HEADING.test(lines[i]!)) {
      out.push([]);
    }
    out.at(-1)!.push(i);
  }
  return out;
}

/** Whether the lines `piece` satisfy `inner`; a piece without a word satisfies nothing. */
function pieceMatches(inner: SearchExpr, lines: string[], piece: number[]): boolean {
  const haystack = piece.flatMap((i) => words(lines[i]!));
  return (
    haystack.length > 0 &&
    satisfies(
      inner,
      (leaf) =>
        leaf.kind === "text" && (!!leaf.term.ignored || ranges(haystack, leaf.term).length > 0),
    )
  );
}

type Scoped = Extract<SearchExpr, { kind: "line" | "section" }>;

/** The pieces of a note that satisfy a `line:` or `section:`. */
function matchingPieces({ kind, inner }: Scoped, text: string): number[][] {
  const lines = text.split("\n");
  const pieces = kind === "line" ? lines.map((_, i) => [i]) : sections(text);
  return pieces.filter((piece) => pieceMatches(inner, lines, piece));
}

/** The leaves that are not below a "not". */
function leaves(expr: SearchExpr): SearchExpr[] {
  if (expr.kind === "all" || expr.kind === "any") return expr.parts.flatMap(leaves);
  return expr.kind === "not" ? [] : [expr];
}

/** The tags of a note: `#name` in the text and `tags:` of the frontmatter. */
function tags(text: string): string[] {
  const inline = [...text.matchAll(/(?:^|\s)#([A-Za-z][\w/-]*)/g)].map((m) => m[1]!);
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "";
  const listed = /^tags:[ \t]*(\[[^\]]*\]|(?:\n[ \t]*-.*)+|.*)/m.exec(frontmatter)?.[1] ?? "";
  return [...inline, ...(listed.match(/[\p{L}\p{N}_][\p{L}\p{N}_/-]*/gu) ?? [])].map((t) =>
    t.toLowerCase(),
  );
}

/** Whether a note has the property and the value; highlight files have no properties. */
function hasProperty(note: DemoNote, name: string, value: string | null): boolean {
  if (note.path.startsWith(".nixe/highlights/")) return false;
  return Object.entries(frontmatterOf(note.text)).some(
    ([key, found]) => key.toLowerCase() === name && (value === null || valueMatches(found, value)),
  );
}

/** The line with the matches between `\u0001` and `\u0002`, null when it has none. */
function mark(line: string, terms: SearchTerm[]): string | null {
  const haystack = words(line);
  const found = terms.flatMap((term) => ranges(haystack, term)).sort((a, b) => a[0] - b[0]);
  if (!found.length) return null;
  let out = "";
  let pos = 0;
  for (const [start, end] of found) {
    if (start < pos) continue;
    out += `${line.slice(pos, start)}\u0001${line.slice(start, end)}\u0002`;
    pos = end;
  }
  return out + line.slice(pos);
}

export function searchNotes(
  notes: DemoNote[],
  input: string,
  root: string | null,
): (DemoNote & { snippets: { line: number; text: string }[] })[] {
  const expr = searchedExpr(parseSearchQuery(input), root !== null);
  if (!expr) return [];
  const wanted = leaves(expr);
  const plain = wanted.flatMap((leaf) => (leaf.kind === "text" ? [leaf.term] : []));
  return notes.flatMap((note) => {
    const haystack = words(`${note.title}\n${note.text}`);
    const noted = tags(note.text);
    const path = note.path.toLowerCase();
    const file = path.slice(path.lastIndexOf("/") + 1);
    const matches = satisfies(expr, (leaf) => {
      switch (leaf.kind) {
        case "text":
          return !!leaf.term.ignored || ranges(haystack, leaf.term).length > 0;
        case "tag":
          return noted.some((t) => t === leaf.value || t.startsWith(`${leaf.value}/`));
        case "path":
          return path.startsWith(leaf.value.toLowerCase());
        case "file":
          return file.includes(leaf.value);
        case "root":
          return leaf.value === root?.toLowerCase();
        case "property":
          return hasProperty(note, leaf.name, leaf.value);
        case "line":
        case "section":
          return matchingPieces(leaf, note.text).length > 0;
        default:
          return false;
      }
    });
    if (!matches) return [];
    // The terms of a scope are marked in the pieces that satisfy it only.
    const scopedTerms = new Map<number, SearchTerm[]>();
    for (const leaf of wanted) {
      if (leaf.kind !== "line" && leaf.kind !== "section") continue;
      for (const i of matchingPieces(leaf, note.text).flat()) {
        scopedTerms.set(i, [...(scopedTerms.get(i) ?? []), ...searchTerms(leaf.inner)]);
      }
    }
    const snippets = note.text.split("\n").flatMap((line, i) => {
      const terms = [...plain, ...(scopedTerms.get(i) ?? [])];
      const text = terms.length ? mark(line, terms) : null;
      return text === null ? [] : [{ line: i + 1, text }];
    });
    return [{ ...note, snippets }];
  });
}
