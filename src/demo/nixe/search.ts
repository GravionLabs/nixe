// The search of the demo backend: the rules of the core (src-tauri/src/index/query.rs) over the
// text of the notes. No ranking: the hits keep the order of the notes.
import type { SearchExpr, SearchTerm } from "../../app/core/index/search-query";
import {
  anyTask,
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

/** The expression as the demo searches it; null when it is none. */
function compile(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern, "gimu");
  } catch {
    return null;
  }
}

/** Where the matches of `pattern` start: the line and the range in it, up to its end at the latest. */
function patternRanges(pattern: string, text: string): [number, [number, number]][] {
  const found = [...text.matchAll(compile(pattern)!)].filter((m) => m[0]);
  return found.map((m) => {
    const before = text.slice(0, m.index).split("\n");
    const line = before.length - 1;
    const start = before[line]!.length;
    const end = Math.min(start + m[0].length, text.split("\n")[line]!.length);
    return [line, [start, end]];
  });
}

/** Every expression of `expr`, also below a "not". */
function allPatterns(expr: SearchExpr): string[] {
  if (expr.kind === "all" || expr.kind === "any") return expr.parts.flatMap(allPatterns);
  if (expr.kind === "not") return allPatterns(expr.part);
  if ("inner" in expr) return allPatterns(expr.inner);
  return expr.kind === "regex" ? [expr.pattern] : [];
}

/** The expressions of `expr` that are not below a "not". */
function patternsOf(expr: SearchExpr): string[] {
  return leaves(expr).flatMap((leaf) => {
    if ("inner" in leaf) return patternsOf(leaf.inner);
    return leaf.kind === "regex" ? [leaf.pattern] : [];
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

/**
 * Whether the lines `piece` satisfy `inner`; a piece without a word satisfies nothing but an
 * expression.
 */
function pieceMatches(inner: SearchExpr, lines: string[], piece: number[]): boolean {
  const haystack = piece.flatMap((i) => words(lines[i]!));
  const text = piece.map((i) => lines[i]!).join("\n");
  return (
    (haystack.length > 0 || patternsOf(inner).length > 0) &&
    satisfies(inner, (leaf) => {
      if (leaf.kind === "regex") return compile(leaf.pattern)!.test(text);
      return (
        leaf.kind === "text" && (!!leaf.term.ignored || ranges(haystack, leaf.term).length > 0)
      );
    })
  );
}

type Scoped = Extract<SearchExpr, { kind: "line" | "section" }>;

/** The pieces of a note that satisfy a `line:` or `section:`. */
function matchingPieces({ kind, inner }: Scoped, text: string): number[][] {
  const lines = text.split("\n");
  const pieces = kind === "line" ? lines.map((_, i) => [i]) : sections(text);
  return pieces.filter((piece) => pieceMatches(inner, lines, piece));
}

/** A line without its `%%comments%%`; `open` says whether one of an earlier line goes on. */
function uncomment(line: string, open: boolean): { text: string; open: boolean } {
  let text = "";
  for (let i = 0; i < line.length;) {
    if (open) {
      const end = line.indexOf("%%", i);
      if (end < 0) break;
      open = false;
      i = end + 2;
      continue;
    }
    // A code span keeps its `%%`.
    const rest = line.slice(i);
    const code = /^(`+)[\s\S]*?(?<!`)\1(?!`)/u.exec(rest)?.[0] ?? /^`+/u.exec(rest)?.[0];
    if (code) {
      text += code;
      i += code.length;
    } else if (line.startsWith("%%", i)) {
      open = true;
      i += 2;
    } else {
      text += line[i++];
    }
  }
  return { text, open };
}

/** The marker of the table `tasks` (`TASK_LINE` of the core). */
const TASK = /^(?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]/u;
/** A code fence, also in a quote or a list item. */
const FENCE = /^(?:\s|>|[-*+] |\d+[.)] )*(`{3,}|~{3,})(.*)$/u;

interface Task {
  /** 0-based. */
  line: number;
  done: boolean;
  text: string;
}

/** The tasks of a note: none in the frontmatter, in code blocks or in comments. */
function tasks(source: string): Task[] {
  const lines = source.split("\n").map((line) => line.replace(/\r$/u, ""));
  const first = /^---\n[\s\S]*?\n(?:---|\.\.\.)(?:\n|$)/u.exec(source)?.[0].split("\n").length ?? 1;
  const out: Task[] = [];
  let fence = "";
  let comment = false;
  for (let i = first - 1; i < lines.length; i++) {
    const line = lines[i]!;
    const [, marker = "", info = ""] = FENCE.exec(line) ?? [];
    if (fence) {
      if (marker.startsWith(fence) && !info.trim()) fence = "";
      continue;
    }
    if (marker && !comment && !(marker.startsWith("`") && info.includes("`"))) {
      fence = marker;
      continue;
    }
    const inside = comment;
    const { text, open } = uncomment(line, comment);
    comment = open;
    const found = inside ? null : TASK.exec(line);
    if (found) {
      out.push({ line: i, done: found[1] !== " ", text: text.slice(found[0].length).trim() });
    }
  }
  return out;
}

type TaskLeaf = Extract<SearchExpr, { kind: "task" }>;

/** The tasks of a note that satisfy a `task:`, `task-todo:` or `task-done:`. */
function matchingTasks({ done, inner }: TaskLeaf, text: string): Task[] {
  return tasks(text).filter(
    (task) =>
      (done === null || task.done === done) &&
      (anyTask(inner) || pieceMatches(inner, [task.text], [0])),
  );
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

/**
 * The line with the matches between `\u0001` and `\u0002`; `taskTerms` are looked for behind the
 * checkbox only, `others` are the ranges of the expressions. Null when it has none, unless
 * `listed`.
 */
function mark(
  line: string,
  terms: SearchTerm[],
  taskTerms: SearchTerm[],
  listed: boolean,
  others: [number, number][],
): string | null {
  const haystack = words(line);
  const checkbox = line.indexOf("]");
  const found = [
    ...terms.flatMap((term) => ranges(haystack, term)),
    ...taskTerms.flatMap((term) => ranges(haystack, term)).filter(([start]) => start > checkbox),
    ...others.filter(([start, end]) => start < end),
  ].sort((a, b) => a[0] - b[0]);
  if (!found.length && !listed) return null;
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
  if (!expr || allPatterns(expr).some((pattern) => !compile(pattern))) return [];
  const wanted = leaves(expr);
  const patterns = wanted.flatMap((leaf) => (leaf.kind === "regex" ? [leaf.pattern] : []));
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
        case "regex":
          return compile(leaf.pattern)!.test(note.text);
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
        case "task":
          return matchingTasks(leaf, note.text).length > 0;
        default:
          return false;
      }
    });
    if (!matches) return [];
    // The terms of a scope are marked in the pieces that satisfy it only, those of a task operator
    // in the lines of its tasks, which are listed also without a mark.
    const lines = note.text.split("\n");
    const scopedTerms = new Map<number, SearchTerm[]>();
    const taskTerms = new Map<number, SearchTerm[]>();
    const matched = new Map<number, [number, number][]>();
    /** Marks the matches of `found` in `text`, which starts at `line` and `column` of the note. */
    const markPatterns = (found: string[], text: string, line: number, column = 0): void => {
      for (const pattern of found) {
        for (const [at, [start, end]] of patternRanges(pattern, text)) {
          const range: [number, number] = [start + column, end + column];
          matched.set(line + at, [...(matched.get(line + at) ?? []), range]);
        }
      }
    };
    markPatterns(patterns, note.text, 0);
    for (const leaf of wanted) {
      if (leaf.kind === "task") {
        for (const { line } of matchingTasks(leaf, note.text)) {
          taskTerms.set(line, [...(taskTerms.get(line) ?? []), ...searchTerms(leaf.inner)]);
          // `^` stands right behind the checkbox.
          const source = lines[line]!;
          const behind = source.slice(source.indexOf("]") + 1).trimStart();
          markPatterns(patternsOf(leaf.inner), behind, line, source.length - behind.length);
        }
      }
      if (leaf.kind !== "line" && leaf.kind !== "section") continue;
      for (const piece of matchingPieces(leaf, note.text)) {
        const text = piece.map((i) => lines[i]!).join("\n");
        markPatterns(patternsOf(leaf.inner), text, piece[0]!);
        for (const i of piece) {
          scopedTerms.set(i, [...(scopedTerms.get(i) ?? []), ...searchTerms(leaf.inner)]);
        }
      }
    }
    const snippets = lines.flatMap((line, i) => {
      const terms = [...plain, ...(scopedTerms.get(i) ?? [])];
      const task = taskTerms.get(i);
      const found = matched.get(i);
      const listed = !!task || !!found;
      const text =
        terms.length || listed ? mark(line, terms, task ?? [], listed, found ?? []) : null;
      return text === null ? [] : [{ line: i + 1, text }];
    });
    return [{ ...note, snippets }];
  });
}
