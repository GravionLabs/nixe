// The search of the demo backend: the rules of the core (src-tauri/src/index/query.rs) over the
// text of the notes. No ranking: the hits keep the order of the notes.
import type { SearchTerm } from "../../app/core/index/search-query";
import { looksForSomething, parseSearchQuery } from "../../app/core/index/search-query";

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

/** The tags of a note: `#name` in the text and `tags:` of the frontmatter. */
function tags(text: string): string[] {
  const inline = [...text.matchAll(/(?:^|\s)#([A-Za-z][\w/-]*)/g)].map((m) => m[1]!);
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "";
  const listed = /^tags:[ \t]*(\[[^\]]*\]|(?:\n[ \t]*-.*)+|.*)/m.exec(frontmatter)?.[1] ?? "";
  return [...inline, ...(listed.match(/[\p{L}\p{N}_][\p{L}\p{N}_/-]*/gu) ?? [])].map((t) =>
    t.toLowerCase(),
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
  const query = parseSearchQuery(input);
  if (!looksForSomething(query, root !== null)) return [];
  if (root !== null) {
    const names = (list: string[]): boolean => list.includes(root.toLowerCase());
    if ((query.roots.length && !names(query.roots)) || names(query.not.roots)) return [];
  }
  const terms = query.groups.flat();
  return notes.flatMap((note) => {
    const haystack = words(`${note.title}\n${note.text}`);
    const has = (term: SearchTerm): boolean => ranges(haystack, term).length > 0;
    const noted = tags(note.text);
    const tagged = (tag: string): boolean =>
      noted.some((t) => t === tag || t.startsWith(`${tag}/`));
    const path = note.path.toLowerCase();
    const under = (prefix: string): boolean => path.startsWith(prefix.toLowerCase());
    const file = path.slice(path.lastIndexOf("/") + 1);
    const named = (part: string): boolean => file.includes(part);
    const matches =
      query.groups.every((group) => group.some(has)) &&
      query.tags.every(tagged) &&
      query.paths.every(under) &&
      query.files.every(named) &&
      !query.not.terms.some(has) &&
      !query.not.tags.some(tagged) &&
      !query.not.paths.some(under) &&
      !query.not.files.some(named);
    if (!matches) return [];
    const snippets = note.text.split("\n").flatMap((line, i) => {
      const text = terms.length ? mark(line, terms) : null;
      return text === null ? [] : [{ line: i + 1, text }];
    });
    return [{ ...note, snippets }];
  });
}
