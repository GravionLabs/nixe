import type { MindMapStart, RootArg } from "../file/backend";
import { basename, isMarkdownPath, toSlashes } from "../markdown/paths";

/** The start of the mind map of the note at `file`; null for no note of one of the `roots`. */
export function noteStart(file: string, roots: readonly RootArg[]): MindMapStart | null {
  const path = toSlashes(file);
  if (!isMarkdownPath(path)) return null;
  let found: string | null = null;
  // A root may lie inside another one: the note belongs to the deepest.
  for (const root of roots) {
    const dir = `${toSlashes(root.path).replace(/\/$/, "")}/`;
    if (path.startsWith(dir) && (found === null || root.path.length > found.length))
      found = root.path;
  }
  if (found === null) return null;
  const rel = path.slice(toSlashes(found).replace(/\/$/, "").length + 1);
  return { note: { root: found, path: rel } };
}

export function sameStart(a: MindMapStart | null, b: MindMapStart): boolean {
  if (a === null) return false;
  if ("query" in a) return "query" in b && a.query === b.query;
  return "note" in b && a.note.root === b.note.root && a.note.path === b.note.path;
}

/** What the tab is named after: the file name of the note, or the query. */
export function startName(start: MindMapStart): string {
  if ("query" in start) return start.query;
  return basename(start.note.path).replace(/\.(md|markdown|mdown|mkd)$/i, "");
}
