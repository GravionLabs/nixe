import type { Document, Node as YamlNode, Pair, Scalar, YAMLMap, YAMLSeq } from "yaml";
import { isMap, isScalar, isSeq, parse, parseDocument } from "yaml";

import { conditionExpression, filtersValue, readFilters } from "./base-filter";
import type { FilterCondition } from "./base-filter";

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

/**
 * Takes the entry `column` of `order` of a view away (#1029); the last column stays. The column is
 * named by its id, not by its place: the table leaves out entries of `order` it cannot show.
 */
export interface HideColumn {
  kind: "hideColumn";
  view: number;
  column: string;
}

/** Moves the entry `column` of `order` of a view to the place of the entry `to` (#1029). */
export interface MoveColumn {
  kind: "moveColumn";
  view: number;
  column: string;
  to: string;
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

/**
 * Sets the `filters` of a view to the conditions of the filter bar (#1017), joined with `and`; none
 * removes the key. A `filters` the bar cannot read is refused, never replaced.
 */
export interface SetFilters {
  kind: "setFilters";
  view: number;
  conditions: FilterCondition[];
}

/**
 * Adds a table view named `name` after the last one (#1018), with the `order` of view `from`; a base
 * without `views` gets its implicit view first, so the new one is the second.
 */
export interface AddView {
  kind: "addView";
  /** The view whose `order` the new one gets. */
  from: number;
  name: string;
}

/** Sets the `name` of a view. */
export interface RenameView {
  kind: "renameView";
  view: number;
  name: string;
}

/** Puts a copy of a view after it, named `name`. */
export interface DuplicateView {
  kind: "duplicateView";
  view: number;
  name: string;
}

/** Sets the `type` of a view: a table or cards. */
export interface SetViewType {
  kind: "setViewType";
  view: number;
  type: "table" | "cards";
}

/** Removes a view; the last one stays. */
export interface DeleteView {
  kind: "deleteView";
  view: number;
}

export type BaseEdit =
  | AddColumn
  | HideColumn
  | MoveColumn
  | SetSort
  | SetFilters
  | AddView
  | RenameView
  | DuplicateView
  | SetViewType
  | DeleteView;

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
  if (edit.kind === "duplicateView") return duplicated(doc, text, eol, edit);
  const insertion = insertionOf(doc, text, eol, edit);
  if (!insertion) return { refused: "unsupported" };
  // Nothing to change (removing a sort or filters the view has not): the file stays as it is.
  if (insertion.text === "" && insertion.end === undefined) return { text };
  const next =
    text.slice(0, insertion.at) + insertion.text + text.slice(insertion.end ?? insertion.at);
  return verified(doc, next, edit) ? { text: next } : { refused: "unsupported" };
}

function insertionOf(
  doc: Document,
  text: string,
  eol: string,
  edit: Exclude<BaseEdit, DuplicateView>,
): Insertion | null {
  switch (edit.kind) {
    case "addColumn":
      return addColumn(doc, text, eol, edit);
    case "hideColumn":
    case "moveColumn":
      return reorderColumns(doc, text, eol, edit);
    case "setSort":
      return setSort(doc, text, eol, edit);
    case "setFilters":
      return setFilters(doc, text, eol, edit);
    case "addView":
      return addView(doc, text, eol, edit);
    case "renameView":
      return setScalarKey(doc, text, eol, edit.view, "name", edit.name);
    case "setViewType":
      return setScalarKey(doc, text, eol, edit.view, "type", edit.type);
    case "deleteView":
      return deleteView(doc, text, edit);
  }
}

/**
 * A copy of the lines of a view after it, then the copy renamed: both steps are checked, the
 * first one against a base that holds the view twice.
 */
function duplicated(doc: Document, text: string, eol: string, edit: DuplicateView): BaseEditResult {
  const view = viewNode(doc, edit.view);
  if (!view) return { refused: "unsupported" };
  const start = text.lastIndexOf("\n", view.range![0] - 1) + 1;
  // The first key follows the dash of the item: the lines start with it.
  if (!/^ *- +$/.test(text.slice(start, view.range![0]))) return { refused: "unsupported" };
  const at = afterLine(text, view.range![1]);
  const copy = text.slice(start, at);
  const insertion = insertLine(text, at, copy.replace(/\r?\n$/, ""), eol);
  const next = text.slice(0, insertion.at) + insertion.text + text.slice(insertion.at);
  const before = doc.toJS({ maxAliasCount: -1 }) as Record<string, unknown>;
  const views = (before["views"] as unknown[]).slice();
  views.splice(edit.view + 1, 0, structuredClone(views[edit.view]));
  if (!sameValue(parseDocument(next).toJS({ maxAliasCount: -1 }) as unknown, { ...before, views }))
    return { refused: "unsupported" };
  return editBase(next, { kind: "renameView", view: edit.view + 1, name: edit.name });
}

/** The map of view `index` when it is a block mapping the writer can change. */
function viewNode(doc: Document, index: number): YAMLMap | null {
  const root = doc.contents;
  if (!isMap(root) || root.flow) return null;
  const views = pairOf(root, "views")?.value;
  if (!isSeq(views) || views.flow || views.anchor) return null;
  const view = views.items[index] as YamlNode | undefined;
  return isMap(view) && !view.flow && !view.anchor ? view : null;
}

/** Sets `key` of view `index` to the string `value`; the value of an existing key is replaced in place. */
function setScalarKey(
  doc: Document,
  text: string,
  eol: string,
  index: number,
  key: string,
  value: string,
): Insertion | null {
  const view = viewNode(doc, index);
  if (!view) return null;
  const pair = pairOf(view, key);
  const node = pair?.value as YamlNode | null | undefined;
  if (isScalar(node) && node.range && node.source !== "" && !node.anchor) {
    return { at: node.range[0], end: node.range[1], text: scalarText(value) };
  }
  if (pair)
    return setKey(doc, text, eol, index, key, (indent) => `${indent}${key}: ${scalarText(value)}`);
  // A view without the key: a line at the end of the view.
  const indent = " ".repeat(columnOf(text, view.range![0]));
  return insertLine(
    text,
    afterLine(text, view.range![1]),
    `${indent}${key}: ${scalarText(value)}`,
    eol,
  );
}

/** The lines of view `index` go; the base keeps at least one view. */
function deleteView(doc: Document, text: string, edit: DeleteView): Insertion | null {
  const view = viewNode(doc, edit.view);
  const views = pairOf(doc.contents as YAMLMap, "views")!.value as YAMLSeq;
  if (!view || views.items.length < 2) return null;
  const start = text.lastIndexOf("\n", view.range![0] - 1) + 1;
  if (!/^ *- +$/.test(text.slice(start, view.range![0]))) return null;
  return { at: start, end: afterLine(text, view.range![1]), text: "" };
}

/** A new table view after the last one, written as a block item. */
function addView(doc: Document, text: string, eol: string, edit: AddView): Insertion | null {
  const before = doc.toJS({ maxAliasCount: -1 }) as unknown;
  const root = doc.contents;
  const lines = (indent: string, from: unknown): string => {
    const order = isRecord(from) && Array.isArray(from["order"]) ? from["order"] : null;
    return [
      `${indent}- type: table`,
      `${indent}  name: ${scalarText(edit.name)}`,
      ...(order
        ? [`${indent}  order: [${order.map((e) => scalarText(String(e))).join(", ")}]`]
        : []),
    ].join(eol);
  };
  const empty = root === null || (isScalar(root) && root.value === null && root.source === "");
  if ((empty || (isMap(root) && !root.flow && !pairOf(root, "views"))) && edit.from === 0) {
    if (isMap(root) && columnOf(text, root.range![0]) !== 0) return null;
    return {
      at: text.length,
      text: `${lineStart(text, eol)}views:${eol}  - type: table${eol}${lines("  ", null)}${eol}`,
    };
  }
  const views = viewNode(doc, 0) ? (pairOf(root as YAMLMap, "views")!.value as YAMLSeq) : null;
  if (!views) return null;
  const last = views.items.at(-1) as YamlNode | undefined;
  const first = viewNode(doc, 0);
  if (!last || !first || !isMap(last) || last.flow || last.anchor) return null;
  const start = text.lastIndexOf("\n", last.range![0] - 1) + 1;
  const dash = /^( *)- +$/.exec(text.slice(start, last.range![0]));
  if (!dash) return null;
  const list = (before as Record<string, unknown>)["views"] as unknown[];
  return insertLine(text, afterLine(text, last.range![1]), lines(dash[1]!, list[edit.from]), eol);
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

/** The `filters` of the base and of view `view` as the file holds them; undefined without one. */
export function baseFilters(text: string, view: number): { base: unknown; view: unknown } {
  const doc = parseDocument(text);
  if (doc.errors.length) return { base: undefined, view: undefined };
  const root = doc.toJS({ maxAliasCount: -1 }) as unknown;
  if (!isRecord(root)) return { base: undefined, view: undefined };
  const views = root["views"];
  const shown: unknown = Array.isArray(views) ? views[view] : undefined;
  return { base: root["filters"], view: isRecord(shown) ? shown["filters"] : undefined };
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

/** `order` with the change of `edit`; null when it cannot be made (an index out of range, the last column). */
function reordered(
  order: unknown[],
  ids: unknown[],
  edit: HideColumn | MoveColumn,
): unknown[] | null {
  const copy = [...order];
  const index = ids.indexOf(edit.column);
  if (index < 0) return null;
  if (edit.kind === "hideColumn") {
    if (copy.length < 2) return null;
    copy.splice(index, 1);
    return copy;
  }
  const to = ids.indexOf(edit.to);
  if (to < 0) return null;
  const [moved] = copy.splice(index, 1);
  copy.splice(to, 0, moved);
  return copy;
}

/**
 * Hides or moves a column (#1029): the entries of `order` are written again in the new sequence,
 * each as the text it had (quoting stays); a flow list stays `[a, b]`, a block list `- a` lines.
 * A comment inside the list is refused, as it would be lost.
 */
function reorderColumns(
  doc: Document,
  text: string,
  eol: string,
  edit: HideColumn | MoveColumn,
): Insertion | null {
  return editView(
    doc,
    text,
    eol,
    edit.view,
    () => "",
    (view) => {
      const order = pairOf(view, "order")?.value as YamlNode | null | undefined;
      if (!isSeq(order) || order.anchor || order.items.length === 0) return null;
      if (!order.items.every((item) => isScalar(item) && !item.anchor && item.range)) return null;
      const items = order.items as Scalar[];
      const raws = items.map((item) => text.slice(item.range![0], item.range![1]));
      const next = reordered(
        raws,
        items.map((item) => item.value),
        edit,
      ) as string[] | null;
      if (!next) return null;
      if (order.flow) {
        const [start, end] = order.range!;
        if (text[start] !== "[" || text[end - 1] !== "]") return null;
        if (text.slice(start, end).includes("#")) return null;
        return { at: start, end, text: `[${next.join(", ")}]` };
      }
      const dash = text.lastIndexOf("-", items[0]!.range![0]);
      const first = dash < 0 ? -1 : text.lastIndexOf("\n", dash) + 1;
      if (first < 0 || !/^ *$/.test(text.slice(first, dash))) return null;
      const indent = text.slice(first, dash);
      const end = afterLine(text, items.at(-1)!.range![1]);
      if (text.slice(first, end).includes("#")) return null;
      const body = next.map((raw) => `${indent}- ${raw}`).join(eol);
      const last = end === text.length && !text.endsWith("\n");
      return { at: first, end, text: last ? body : body + eol };
    },
  );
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
  const lines = edit.sort.length
    ? (indent: string): string => sortLines(indent, edit.sort, eol)
    : null;
  return setKey(doc, text, eol, edit.view, "sort", lines);
}

/** The lines of a `filters` key for `conditions` (at least one), without a final line end. */
function filtersLines(indent: string, conditions: FilterCondition[], eol: string): string {
  const expressions = conditions.map((c) => expressionScalar(conditionExpression(c)));
  if (expressions.length === 1) return `${indent}filters: ${expressions[0]}`;
  return [
    `${indent}filters:`,
    `${indent}  and:`,
    ...expressions.map((expression) => `${indent}    - ${expression}`),
  ].join(eol);
}

function setFilters(doc: Document, text: string, eol: string, edit: SetFilters): Insertion | null {
  // The bar only replaces what it can read back as its conditions.
  const views = (doc.toJS({ maxAliasCount: -1 }) as Record<string, unknown> | null)?.["views"];
  const view: unknown = Array.isArray(views) ? views[edit.view] : undefined;
  if (isRecord(view) && readFilters(view["filters"]) === null) return null;
  const lines = edit.conditions.length
    ? (indent: string): string => filtersLines(indent, edit.conditions, eol)
    : null;
  return setKey(doc, text, eol, edit.view, "filters", lines);
}

/**
 * Sets `key` of view `index` to the lines `lines` makes, replacing its pair or appending one to the
 * view; `null` removes the pair (nothing to do for a base or view without it).
 */
function setKey(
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
function replaceKey(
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

/**
 * An expression as a YAML scalar: plain when it can be, else in single quotes (an expression
 * usually holds `"`), else double-quoted for a control character.
 */
export function expressionScalar(expression: string): string {
  const plain = scalarText(expression);
  const control = [...expression].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);
  if (!plain.startsWith('"') || control) return plain;
  return `'${expression.replaceAll("'", "''")}'`;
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
function verified(doc: Document, next: string, edit: Exclude<BaseEdit, DuplicateView>): boolean {
  const after = parseDocument(next);
  if (after.errors.length) return false;
  const expected = expectedBase(doc.toJS({ maxAliasCount: -1 }) as unknown, edit);
  return expected !== null && sameValue(after.toJS({ maxAliasCount: -1 }) as unknown, expected);
}

/** The base `before` (as parsed) with the requested change. */
function expectedBase(before: unknown, edit: Exclude<BaseEdit, DuplicateView>): unknown {
  if (edit.kind === "addColumn") return withColumn(before, edit);
  if (edit.kind === "hideColumn" || edit.kind === "moveColumn") return withOrder(before, edit);
  if (edit.kind === "addView" || edit.kind === "renameView" || edit.kind === "setViewType")
    return withView(before, edit);
  if (edit.kind === "deleteView") return withoutView(before, edit.view);
  if (edit.kind === "setSort")
    return withKey(before, edit.view, "sort", edit.sort.length ? edit.sort : undefined);
  return withKey(before, edit.view, "filters", filtersValue(edit.conditions));
}

/** `before` with `key` of view `index` set to `value`; undefined removes it. */
function withKey(before: unknown, index: number, key: string, value: unknown): unknown {
  if (value === undefined && !isRecord(before)) return before;
  const root: Record<string, unknown> = isRecord(before) ? { ...before } : {};
  if (before !== null && before !== undefined && !isRecord(before)) return null;
  const views = root["views"];
  if (views === null || views === undefined) {
    if (value !== undefined) root["views"] = [{ type: "table", [key]: value }];
    return root;
  }
  if (!Array.isArray(views)) return null;
  const view: unknown = views[index];
  if (!isRecord(view)) return null;
  const { [key]: _old, ...rest } = view;
  const copy = [...views];
  copy[index] = value === undefined ? rest : { ...rest, [key]: value };
  root["views"] = copy;
  return root;
}

function withView(before: unknown, edit: AddView | RenameView | SetViewType): unknown {
  if (before !== null && before !== undefined && !isRecord(before)) return null;
  const root: Record<string, unknown> = isRecord(before) ? { ...before } : {};
  const views = root["views"];
  if (edit.kind === "addView") {
    const list: unknown[] = views === undefined ? [{ type: "table" }] : [];
    if (views !== undefined) {
      if (!Array.isArray(views)) return null;
      list.push(...views);
    }
    const source: unknown = list[edit.from];
    const order = isRecord(source) ? source["order"] : undefined;
    list.push({ type: "table", name: edit.name, ...(Array.isArray(order) ? { order } : {}) });
    root["views"] = list;
    return root;
  }
  if (!Array.isArray(views) || !isRecord(views[edit.view])) return null;
  const copy = [...views];
  const shown = views[edit.view] as Record<string, unknown>;
  copy[edit.view] =
    edit.kind === "renameView" ? { ...shown, name: edit.name } : { ...shown, type: edit.type };
  root["views"] = copy;
  return root;
}

function withoutView(before: unknown, index: number): unknown {
  if (!isRecord(before) || !Array.isArray(before["views"]) || before["views"].length < 2)
    return null;
  return { ...before, views: before["views"].filter((_, i) => i !== index) };
}

function withOrder(before: unknown, edit: HideColumn | MoveColumn): unknown {
  const views = isRecord(before) ? before["views"] : null;
  const view: unknown = Array.isArray(views) ? views[edit.view] : null;
  const order = isRecord(view) ? view["order"] : null;
  if (!Array.isArray(order)) return null;
  const next = reordered(order, order, edit);
  return next && withKey(before, edit.view, "order", next);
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
