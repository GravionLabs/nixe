import type { Document, Node as YamlNode, Scalar, YAMLMap, YAMLSeq } from "yaml";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";

import { conditionExpression, readFilters } from "./base-filter";
import type { FilterCondition } from "./base-filter";
import type {
  AddColumn,
  HideColumn,
  MoveColumn,
  SortEntry,
  SetSort,
  SetFilters,
  AddView,
  DuplicateView,
  DeleteView,
  BaseEdit,
  BaseEditResult,
  Insertion,
} from "./base-edit-types";
import { FILE_NAME } from "./base-edit-types";
import {
  intoFlowList,
  intoBlockList,
  insertLine,
  pairOf,
  columnOf,
  lineEnd,
  beforeEol,
  afterLine,
  lineStart,
  scalarText,
  expressionScalar,
} from "./base-edit-text";
import { reordered, verified, isRecord, sameValue } from "./base-edit-verify";

/**
 * The writer of a `.base` file (#1015): it takes the text of the file and one change of a view and
 * returns the new text. Only the lines of the edited key change: comments, the order of the keys,
 * quoting, unknown keys and the style of the lists (`[a, b]` or `- a`) stay as they are, because
 * the change is inserted into the text instead of writing the parsed YAML again.
 *
 * Every result is parsed again and must equal the old base with exactly the requested change;
 * else the file is refused, as is a file that cannot be changed safely.
 */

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
