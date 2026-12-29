import type { Document, Node as YamlNode, YAMLMap } from "yaml";
import { isMap, isScalar, isSeq } from "yaml";

import type { Insertion } from "./base-edit-types";
import {
  afterLine,
  beforeEol,
  columnOf,
  insertLine,
  lineEnd,
  lineStart,
  pairOf,
} from "./base-edit-text";

/** The views of a parsed `.base` file and the keys of one, as places in its text. */

/** The map of view `index` when it is a block mapping the writer can change. */
export function viewNode(doc: Document, index: number): YAMLMap | null {
  const root = doc.contents;
  if (!isMap(root) || root.flow) return null;
  const views = pairOf(root, "views")?.value;
  if (!isSeq(views) || views.flow || views.anchor) return null;
  const view = views.items[index] as YamlNode | undefined;
  return isMap(view) && !view.flow && !view.anchor ? view : null;
}

/**
 * Sets `key` of view `index` to the lines `lines` makes, replacing its pair or appending one to the
 * view; `null` removes the pair (nothing to do for a base or view without it).
 */
export function setKey(
  doc: Document,
  text: string,
  eol: string,
  index: number,
  key: string,
  lines: ((indent: string) => string) | null,
): Insertion | null {
  const root = doc.contents;
  if (lines === null) {
    if (!isMap(root) || root.flow) return isMap(root) ? null : { at: 0, text: "" };
    const views = pairOf(root, "views")?.value;
    if (!isSeq(views)) return views === undefined || views === null ? { at: 0, text: "" } : null;
    const view = views.items[index] as YamlNode | undefined;
    if (!isMap(view) || view.flow || view.anchor) return null;
    return pairOf(view, key) ? replaceKey(text, view, key, "", eol) : { at: 0, text: "" };
  }
  return editView(doc, text, eol, index, lines, (view) => {
    if (pairOf(view, key)) return replaceKey(text, view, key, lines, eol);
    const indent = columnOf(text, view.range![0]);
    return insertLine(text, afterLine(text, view.range![1]), lines(" ".repeat(indent)), eol);
  });
}

/** Replaces the `key` pair of `view` by the lines `lines` makes (none: the pair is removed). */
export function replaceKey(
  text: string,
  view: YAMLMap,
  key: string,
  lines: string | ((indent: string) => string),
  eol: string,
): Insertion | null {
  const pair = pairOf(view, key)!;
  const node = pair.key as YamlNode;
  const start = text.lastIndexOf("\n", node.range![0] - 1) + 1;
  // The key must start its line: as the first key of `- type: table` it follows a dash.
  if (!/^ *$/.test(text.slice(start, node.range![0]))) return null;
  const value = pair.value as YamlNode | null;
  const end = afterLine(text, Math.max(node.range![1], value?.range?.[1] ?? 0));
  const body = typeof lines === "string" ? lines : lines(" ".repeat(node.range![0] - start));
  const last = end === text.length && !text.endsWith("\n");
  return { at: start, end, text: body && (last ? body : body + eol) };
}

/**
 * Finds the view `index` of the base and calls `into` with it; a base without views (or an empty
 * file) gets its first view, written with `fresh`.
 */
export function editView(
  doc: Document,
  text: string,
  eol: string,
  index: number,
  fresh: (indent: string) => string,
  into: (view: YAMLMap) => Insertion | null,
): Insertion | null {
  const root = doc.contents;
  if (root === null || (isScalar(root) && root.value === null && root.source === "")) {
    // An empty file, or one with comments only: the base gets its first view.
    if (index !== 0) return null;
    return { at: text.length, text: lineStart(text, eol) + newViews("", eol, fresh) };
  }
  if (!isMap(root) || root.flow) return null;
  const pair = pairOf(root, "views");
  if (!pair) {
    if (index !== 0) return null;
    const indent = columnOf(text, root.range![0]);
    if (indent !== 0) return null;
    return { at: text.length, text: lineStart(text, eol) + newViews("", eol, fresh) };
  }
  const views = pair.value as YamlNode | null;
  if (isScalar(views) && views.value === null && views.source === "") {
    // `views:` without a value: the list goes below the key.
    if (index !== 0) return null;
    const keyIndent = " ".repeat(columnOf(text, (pair.key as YamlNode).range![0]));
    const at = beforeEol(text, lineEnd(text, (pair.key as YamlNode).range![1]));
    const list = newViews(`${keyIndent}  `, eol, fresh);
    return { at, text: eol + list.slice(0, -eol.length) };
  }
  if (!isSeq(views) || views.flow) return null;
  const view = views.items[index] as YamlNode | undefined;
  if (!isMap(view) || view.flow || view.anchor) return null;
  return into(view);
}

/** The text of `views` with one table view that holds `order`, each line ending with `eol`. */
function newViews(indent: string, eol: string, order: (indent: string) => string): string {
  const head = indent ? "" : `views:${eol}`;
  const item = indent || "  ";
  return `${head}${item}- type: table${eol}${order(`${item}  `)}${eol}`;
}
