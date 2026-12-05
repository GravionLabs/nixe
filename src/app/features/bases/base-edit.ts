import type { Document, Node as YamlNode, Pair, Scalar, YAMLMap, YAMLSeq } from "yaml";
import { isMap, isScalar, isSeq, parse, parseDocument } from "yaml";

/**
 * The writer of a `.base` file (#1015): it takes the text of the file and one change of a view and
 * returns the new text. Only the lines of the edited key change: comments, the order of the keys,
 * quoting, unknown keys and the style of the lists (`[a, b]` or `- a`) stay as they are, because
 * the change is inserted into the text instead of writing the parsed YAML again.
 *
 * Every result is parsed again and must equal the old base with exactly the requested change;
 * else the file is refused, as is a file that cannot be changed safely.
 */

/** The column `order` starts with when the view had none: the only column it showed. */
const FILE_NAME = "file.name";

/** One change of a view of the base. */
export interface AddColumn {
  kind: "addColumn";
  /** The index of the view in `views`; 0 for a base without views, which gets one. */
  view: number;
  /** The entry of `order`: a property name, a `file.` field or `formula.<name>`. */
  column: string;
}

/** A sort entry of a view: the property and its direction. */
export interface SortEntry {
  property: string;
  direction: "ASC" | "DESC";
}

/** Sets the `sort` of a view to `sort` (#1016); an empty list removes the key. */
export interface SetSort {
  kind: "setSort";
  view: number;
  sort: SortEntry[];
}

export type BaseEdit = AddColumn | SetSort;

/**
 * Why a text was refused: `invalid` YAML, or a file written in a form the writer does not change
 * (a flow list with comments inside, `views` that is no list, an anchor, …).
 */
export type BaseEditRefusal = "invalid" | "unsupported";

export type BaseEditResult = { text: string } | { refused: BaseEditRefusal };

/** A place in the text and what is inserted there; `end` replaces the text up to there. */
interface Insertion {
  at: number;
  text: string;
  end?: number;
}

/** Applies `edit` to `text`, the content of a `.base` file. */
export function editBase(text: string, edit: BaseEdit): BaseEditResult {
  const doc = parseDocument(text);
  if (doc.errors.length) return { refused: "invalid" };
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const insertion =
    edit.kind === "addColumn" ? addColumn(doc, text, eol, edit) : setSort(doc, text, eol, edit);
  if (!insertion) return { refused: "unsupported" };
  // Nothing to change (Remove sort without a sort): the file stays as it is.
  if (insertion.text === "" && insertion.end === undefined) return { text };
  const next =
    text.slice(0, insertion.at) + insertion.text + text.slice(insertion.end ?? insertion.at);
  return verified(doc, next, edit) ? { text: next } : { refused: "unsupported" };
}

/** The names of the formulas of the base, in the order of the file; none for invalid YAML. */
export function baseFormulas(text: string): string[] {
  const doc = parseDocument(text);
  if (doc.errors.length || !isMap(doc.contents)) return [];
  const formulas = doc.contents.get("formulas", true);
  if (!isMap(formulas)) return [];
  return formulas.items.flatMap((pair) =>
    isScalar(pair.key) && typeof pair.key.value === "string" ? [pair.key.value] : [],
  );
}

/** The `sort` of view `view` as the file holds it; empty for invalid YAML or a view without one. */
export function baseSort(text: string, view: number): SortEntry[] {
  const doc = parseDocument(text);
  if (doc.errors.length) return [];
  return sortOf(doc.toJS({ maxAliasCount: -1 }) as unknown, view);
}

function sortOf(base: unknown, view: number): SortEntry[] {
  const views = isRecord(base) ? base["views"] : null;
  const sort = Array.isArray(views) && isRecord(views[view]) ? views[view]["sort"] : null;
  if (!Array.isArray(sort)) return [];
  return sort.flatMap((entry: unknown) => {
    if (!isRecord(entry)) return [];
    const property = entry["property"] ?? entry["column"];
    const direction =
      typeof entry["direction"] === "string" ? entry["direction"].toUpperCase() : "ASC";
    return typeof property === "string"
      ? [{ property, direction: direction === "DESC" ? ("DESC" as const) : ("ASC" as const) }]
      : [];
  });
}

/**
 * The entry of `order` for a note property. A name that would read as a `file.` field, a formula
 * or another prefix gets `note.` in front.
 */
export function propertyColumn(name: string): string {
  return /^(file|formula|note)(\.|\[)/.test(name) || name === "file" ? `note.${name}` : name;
}

function addColumn(doc: Document, text: string, eol: string, edit: AddColumn): Insertion | null {
  const entry = scalarText(edit.column);
  const newOrder = (indent: string): string =>
    `${indent}order: [${scalarText(FILE_NAME)}, ${entry}]`;
  return editView(doc, text, eol, edit.view, newOrder, (view) => {
    const orderPair = pairOf(view, "order");
    if (!orderPair) {
      // A view without `order` showed only the file name: that column stays the first.
      const indent = columnOf(text, view.range![0]);
      const at = afterLine(text, view.range![1]);
      return insertLine(text, at, newOrder(" ".repeat(indent)), eol);
    }
    const order = orderPair.value as YamlNode | null;
    if (isScalar(order) && order.value === null && order.source === "") {
      // `order:` without a value.
      const at = order.range![0];
      const before = text[at - 1] === ":" ? " " : "";
      const after = at < text.length && !/[\r\n]/.test(text[at]!) ? " " : "";
      return { at, text: `${before}[${scalarText(FILE_NAME)}, ${entry}]${after}` };
    }
    if (!isSeq(order) || order.anchor) return null;
    if (!order.items.every((item) => isScalar(item) && !item.anchor)) return null;
    return order.flow ? intoFlowList(text, order, entry) : intoBlockList(text, order, entry, eol);
  });
}

/** The lines of a `sort` key with its entries, at `indent`, without a final line end. */
function sortLines(indent: string, sort: SortEntry[], eol: string): string {
  return [
    `${indent}sort:`,
    ...sort.flatMap((entry) => [
      `${indent}  - property: ${scalarText(entry.property)}`,
      `${indent}    direction: ${entry.direction}`,
    ]),
  ].join(eol);
}

function setSort(doc: Document, text: string, eol: string, edit: SetSort): Insertion | null {
  const root = doc.contents;
  if (edit.sort.length === 0) {
    // Remove sort: nothing to do for a base or view without the key.
    if (!isMap(root) || root.flow) return isMap(root) ? null : { at: 0, text: "" };
    const views = pairOf(root, "views")?.value;
    if (!isSeq(views)) return views === undefined || views === null ? { at: 0, text: "" } : null;
    const view = views.items[edit.view] as YamlNode | undefined;
    if (!isMap(view) || view.flow || view.anchor) return null;
    return pairOf(view, "sort") ? replaceSort(text, view, "", eol) : { at: 0, text: "" };
  }
  const lines = (indent: string): string => sortLines(indent, edit.sort, eol);
  return editView(doc, text, eol, edit.view, lines, (view) => {
    if (pairOf(view, "sort")) return replaceSort(text, view, lines, eol);
    const indent = columnOf(text, view.range![0]);
    return insertLine(text, afterLine(text, view.range![1]), lines(" ".repeat(indent)), eol);
  });
}

/** Replaces the `sort` pair of `view` by the lines `lines` makes (none: the pair is removed). */
function replaceSort(
  text: string,
  view: YAMLMap,
  lines: string | ((indent: string) => string),
  eol: string,
): Insertion | null {
  const pair = pairOf(view, "sort")!;
  const key = pair.key as YamlNode;
  const start = text.lastIndexOf("\n", key.range![0] - 1) + 1;
  // The key must start its line: as the first key of `- type: table` it follows a dash.
  if (!/^ *$/.test(text.slice(start, key.range![0]))) return null;
  const value = pair.value as YamlNode | null;
  const end = afterLine(text, Math.max(key.range![1], value?.range?.[1] ?? 0));
  const body = typeof lines === "string" ? lines : lines(" ".repeat(key.range![0] - start));
  const last = end === text.length && !text.endsWith("\n");
  return { at: start, end, text: body && (last ? body : body + eol) };
}

/**
 * Finds the view `index` of the base and calls `into` with it; a base without views (or an empty
 * file) gets its first view, written with `fresh`.
 */
function editView(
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

/** Appends `entry` to a list written `[a, b]`; refused with a comment inside. */
function intoFlowList(text: string, list: YAMLSeq, entry: string): Insertion | null {
  const [start, end] = list.range!;
  if (text[start] !== "[" || text[end - 1] !== "]") return null;
  // The text between the entries holds only brackets, commas and space: no comment.
  let cursor = start;
  for (const item of list.items as Scalar[]) {
    if (text.slice(cursor, item.range![0]).includes("#")) return null;
    cursor = item.range![1];
  }
  if (text.slice(cursor, end).includes("#")) return null;
  const last = list.items.at(-1) as Scalar | undefined;
  if (!last) return { at: end - 1, text: entry };
  return { at: last.range![1], text: `, ${entry}` };
}

/** Appends `entry` to a list written `- a` on lines of their own, as its last line. */
function intoBlockList(text: string, list: YAMLSeq, entry: string, eol: string): Insertion | null {
  const last = list.items.at(-1) as Scalar | undefined;
  if (!last) return null;
  const dash = text.lastIndexOf("-", last.range![0]);
  if (dash < 0) return null;
  const indent = text.slice(text.lastIndexOf("\n", dash) + 1, dash);
  if (!/^ *$/.test(indent)) return null;
  return insertLine(text, afterLine(text, last.range![1]), `${indent}- ${entry}`, eol);
}

/** A new line at `at`, the start of a line or the end of a text without a line end. */
function insertLine(text: string, at: number, line: string, eol: string): Insertion {
  return at === text.length && text.length > 0 && !text.endsWith("\n")
    ? { at, text: eol + line }
    : { at, text: line + eol };
}

/** The pair of `key` in `map`. */
function pairOf(map: YAMLMap, key: string): Pair | undefined {
  return map.items.find((pair) => isScalar(pair.key) && pair.key.value === key);
}

/** The column of the offset `at`. */
function columnOf(text: string, at: number): number {
  return at - (text.lastIndexOf("\n", at - 1) + 1);
}

/** The offset of the line end (`\n`, or the end of the text) of the line that holds `at`. */
function lineEnd(text: string, at: number): number {
  const end = text.indexOf("\n", at);
  return end < 0 ? text.length : end;
}

/** `at` moved before a `\r` that ends the line with `\n`. */
function beforeEol(text: string, at: number): number {
  return text[at - 1] === "\r" ? at - 1 : at;
}

/**
 * The start of the line after the one that ends at `end`, the end of a node; a node that ends with
 * its line break ends there already. The end of the text when there is no next line.
 */
function afterLine(text: string, end: number): number {
  if (end > 0 && text[end - 1] === "\n") return end;
  const at = lineEnd(text, end);
  return at < text.length ? at + 1 : at;
}

/** What goes before an appended block: a line end when the text does not end with one. */
function lineStart(text: string, eol: string): string {
  return text.length > 0 && !text.endsWith("\n") ? eol : "";
}

/**
 * `value` as a YAML scalar that reads back as the same string in a flow and in a block list: plain
 * when it can be, else double-quoted.
 */
export function scalarText(value: string): string {
  const plain =
    value === value.trim() &&
    value !== "" &&
    !/[#,[\]{}:"'&*!|>%@`]/.test(value) &&
    !/^[-?]/.test(value) &&
    readsAs(`[${value}]`, value) &&
    readsAs(`- ${value}`, value);
  return plain ? value : JSON.stringify(value);
}

function readsAs(source: string, value: string): boolean {
  try {
    const list: unknown = parse(source);
    return Array.isArray(list) && list.length === 1 && list[0] === value;
  } catch {
    return false;
  }
}

/** The new text parses to the old base with exactly the requested change. */
function verified(doc: Document, next: string, edit: BaseEdit): boolean {
  const after = parseDocument(next);
  if (after.errors.length) return false;
  const expected = expectedBase(doc.toJS({ maxAliasCount: -1 }) as unknown, edit);
  return expected !== null && sameValue(after.toJS({ maxAliasCount: -1 }) as unknown, expected);
}

/** The base `before` (as parsed) with the requested change. */
function expectedBase(before: unknown, edit: BaseEdit): unknown {
  return edit.kind === "addColumn" ? withColumn(before, edit) : withSort(before, edit);
}

function withSort(before: unknown, edit: SetSort): unknown {
  if (!edit.sort.length && !isRecord(before)) return before;
  const root: Record<string, unknown> = isRecord(before) ? { ...before } : {};
  if (before !== null && before !== undefined && !isRecord(before)) return null;
  const views = root["views"];
  if (views === null || views === undefined) {
    if (edit.sort.length) root["views"] = [{ type: "table", sort: edit.sort }];
    return root;
  }
  if (!Array.isArray(views)) return null;
  const view: unknown = views[edit.view];
  if (!isRecord(view)) return null;
  const { sort: _old, ...rest } = view;
  const copy = [...views];
  copy[edit.view] = edit.sort.length ? { ...rest, sort: edit.sort } : rest;
  root["views"] = copy;
  return root;
}

function withColumn(before: unknown, edit: AddColumn): unknown {
  const root: Record<string, unknown> = isRecord(before) ? { ...before } : {};
  if (before !== null && before !== undefined && !isRecord(before)) return null;
  const views = root["views"];
  if (views === null || views === undefined) {
    root["views"] = [{ type: "table", order: [FILE_NAME, edit.column] }];
    return root;
  }
  if (!Array.isArray(views)) return null;
  const view: unknown = views[edit.view];
  if (!isRecord(view)) return null;
  const order = view["order"];
  if (order !== null && order !== undefined && !Array.isArray(order)) return null;
  const entries = order ? [...(order as unknown[])] : [FILE_NAME];
  const copy = [...views];
  copy[edit.view] = { ...view, order: [...entries, edit.column] };
  root["views"] = copy;
  return root;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Deep equality of parsed YAML; the order of the keys of a mapping does not matter. */
function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => sameValue(item, b[i]));
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}
