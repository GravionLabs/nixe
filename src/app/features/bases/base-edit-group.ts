import type { Document, Node as YamlNode, Pair, Scalar, YAMLMap } from "yaml";
import { isMap, isScalar, parseDocument } from "yaml";

import { afterLine, columnOf, insertLine, pairOf, scalarText } from "./base-edit-text";
import type { BaseEditResult, Insertion, SetGroupBy } from "./base-edit-types";
import { sameProperty, verified } from "./base-edit-verify";
import { replaceKey, setKey, viewNode } from "./base-edit-view";

/**
 * **Group by** of a board (#2147): writes `property` and `direction` of `groupBy` into the view,
 * then removes `groupOrder` when the property is another one, as its values belong to the old one.
 */
export function grouped(
  doc: Document,
  text: string,
  eol: string,
  edit: SetGroupBy,
): BaseEditResult {
  const refused: BaseEditResult = { refused: "unsupported" };
  const view = viewNode(doc, edit.view);
  if (!view) return refused;
  const old = pairOf(view, "groupBy")?.value;
  const before = isMap(old) ? (old.get("property") ?? old.get("column")) : undefined;
  let next = withGroupBy(doc, text, eol, edit);
  if (next === null) return refused;
  if (!sameProperty(before, edit.property)) {
    next = withoutGroupOrder(next, eol, edit.view);
    if (next === null) return refused;
  }
  if (next === text) return { text };
  return verified(doc, next, edit) ? { text: next } : refused;
}

const spliced = (text: string, { at, end, text: inserted }: Insertion): string =>
  text.slice(0, at) + inserted + text.slice(end ?? at);

/** `text` with the property in `groupBy` of the view and a `direction`; null when refused. */
function withGroupBy(doc: Document, text: string, eol: string, edit: SetGroupBy): string | null {
  const view = viewNode(doc, edit.view)!;
  const pair = pairOf(view, "groupBy");
  const value = pair?.value as YamlNode | null | undefined;
  if (!pair || (isScalar(value) && value.value === null)) {
    const insertion = setKey(doc, text, eol, edit.view, "groupBy", (indent) =>
      [
        `${indent}groupBy:`,
        `${indent}  property: ${scalarText(edit.property)}`,
        `${indent}  direction: ASC`,
      ].join(eol),
    );
    return insertion && spliced(text, insertion);
  }
  if (!isMap(value) || value.anchor) return null;
  const changed = withProperty(text, value, eol, edit.property);
  return changed === null ? null : withDirection(changed, eol, edit.view);
}

/** `text` with the `property` of the map `groupBy` set; an old `column` key is renamed. */
function withProperty(text: string, map: YAMLMap, eol: string, property: string): string | null {
  const written = scalarText(property);
  const pair = pairOf(map, "property") ?? pairOf(map, "column");
  if (!pair) return withEntry(text, map, eol, `property: ${written}`, "first");
  const key = pair.key as YamlNode;
  const node = pair.value as YamlNode | null;
  if (!isScalar(node) || !node.range || node.anchor || node.source === "") return null;
  const oldKey = isScalar(key) && key.value === "column";
  // The same property, also written as `note.x`, stays as it is.
  if (!oldKey && sameProperty(node.value, property)) return text;
  let next = `${text.slice(0, node.range[0])}${written}${text.slice(node.range[1])}`;
  if (oldKey)
    next = `${next.slice(0, (key as Scalar).range![0])}property${next.slice((key as Scalar).range![1])}`;
  return next;
}

/** `text` with `direction: ASC` in `groupBy` of the view, unless it has a direction. */
function withDirection(text: string, eol: string, index: number): string | null {
  const view = viewNode(parseDocument(text), index);
  const map = view && (pairOf(view, "groupBy")?.value as YamlNode | null | undefined);
  if (!isMap(map)) return null;
  const pair: Pair | undefined = pairOf(map, "direction");
  if (!pair) return withEntry(text, map, eol, "direction: ASC", "last");
  const node = pair.value as YamlNode | null;
  if (isScalar(node) && node.value !== null) return text;
  // `direction:` without a value is refused, as is a value that is no scalar.
  return null;
}

/** `text` with the entry `entry` added to the map: a line of a block map, else inside the braces. */
function withEntry(
  text: string,
  map: YAMLMap,
  eol: string,
  entry: string,
  place: "first" | "last",
): string | null {
  const [start, end] = map.range!;
  if (map.flow) {
    if (text[start] !== "{" || text[end - 1] !== "}") return null;
    const inside = text.slice(start + 1, end - 1);
    if (inside.includes("#")) return null;
    const space = inside.startsWith(" ") ? " " : "";
    if (inside.trim() === "") return `${text.slice(0, start)}{ ${entry} }${text.slice(end)}`;
    if (place === "first")
      return `${text.slice(0, start + 1)}${space}${entry}, ${text.slice(start + 1 + space.length)}`;
    const last = start + 1 + inside.trimEnd().replace(/,$/, "").length;
    return `${text.slice(0, last)}, ${entry}${text.slice(last)}`;
  }
  const first = map.items[0]?.key as YamlNode | undefined;
  if (!first?.range) return null;
  const indent = " ".repeat(columnOf(text, first.range[0]));
  if (place === "first") {
    const at = text.lastIndexOf("\n", first.range[0] - 1) + 1;
    return spliced(text, { at, text: `${indent}${entry}${eol}` });
  }
  const lastValue = map.items.at(-1)!.value as YamlNode | null;
  if (!lastValue?.range) return null;
  return spliced(text, insertLine(text, afterLine(text, lastValue.range[1]), indent + entry, eol));
}

/** `text` without the `groupOrder` of the view; null when a comment would go with it. */
function withoutGroupOrder(text: string, eol: string, index: number): string | null {
  const view = viewNode(parseDocument(text), index);
  if (!view) return null;
  if (!pairOf(view, "groupOrder")) return text;
  const insertion = replaceKey(text, view, "groupOrder", "", eol);
  if (!insertion) return null;
  const removed = text.slice(insertion.at, insertion.end);
  if (/(^|\s)#/m.test(removed.replace(/"(\\.|[^"\\])*"|'[^']*'/g, '""'))) return null;
  return spliced(text, insertion);
}
