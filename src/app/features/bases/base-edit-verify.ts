import type { Document } from "yaml";
import { parseDocument } from "yaml";

import { filtersValue } from "./base-filter";
import type {
  AddColumn,
  HideColumn,
  MoveColumn,
  AddView,
  RenameView,
  DuplicateView,
  SetViewType,
  SetGroupBy,
  BaseEdit,
} from "./base-edit-types";
import { FILE_NAME } from "./base-edit-types";

/** `order` with the change of `edit`; null when it cannot be made (an index out of range, the last column). */
export function reordered(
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

/** The new text parses to the old base with exactly the requested change. */
export function verified(
  doc: Document,
  next: string,
  edit: Exclude<BaseEdit, DuplicateView>,
): boolean {
  const after = parseDocument(next);
  if (after.errors.length) return false;
  const expected = expectedBase(doc.toJS({ maxAliasCount: -1 }) as unknown, edit);
  if (expected === null) return false;
  try {
    return sameValue(after.toJS({ maxAliasCount: -1 }) as unknown, expected);
  } catch {
    // An alias whose anchor went with the change is no parse error: only `toJS` throws.
    return false;
  }
}

/** The base `before` (as parsed) with the requested change. */
export function expectedBase(before: unknown, edit: Exclude<BaseEdit, DuplicateView>): unknown {
  if (edit.kind === "addColumn") return withColumn(before, edit);
  if (edit.kind === "hideColumn" || edit.kind === "moveColumn") return withOrder(before, edit);
  if (edit.kind === "addView" || edit.kind === "renameView" || edit.kind === "setViewType")
    return withView(before, edit);
  if (edit.kind === "setGroupBy") return withGroupBy(before, edit);
  if (edit.kind === "deleteView") return withoutView(before, edit.view);
  if (edit.kind === "setSort")
    return withKey(before, edit.view, "sort", edit.sort.length ? edit.sort : undefined);
  return withKey(before, edit.view, "filters", filtersValue(edit.conditions));
}

/** `before` with `key` of view `index` set to `value`; undefined removes it. */
export function withKey(before: unknown, index: number, key: string, value: unknown): unknown {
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

/** What a property id reads: a `file.` field, a formula or a note property, whose name ignores case. */
function sourceOf(id: string): string {
  if (id.startsWith("file.")) return id;
  const [, prefix, , bracketed, dotted] =
    /^(formula|note)(?:\[(["'])(.*)\2\]|\.(.*))$/su.exec(id) ?? [];
  const name = bracketed ?? dotted ?? id;
  return prefix === "formula" ? `formula.${name}` : `note.${name.toLowerCase()}`;
}

/** Whether two property ids mean the same, as bases/mod.rs `source_of` reads them. */
export function sameProperty(a: unknown, b: string): boolean {
  return typeof a === "string" && sourceOf(a) === sourceOf(b);
}

export function withGroupBy(before: unknown, edit: SetGroupBy): unknown {
  const views = isRecord(before) ? before["views"] : null;
  const view: unknown = Array.isArray(views) ? views[edit.view] : null;
  if (!isRecord(view)) return null;
  const old = isRecord(view["groupBy"]) ? view["groupBy"] : {};
  // Obsidian once wrote the property as `column`; it is renamed.
  const { column, property, direction, ...others } = old;
  const same = sameProperty(property ?? column, edit.property);
  const groupBy = {
    ...others,
    property: same && property !== undefined ? property : edit.property,
    direction: direction ?? "ASC",
  };
  const next = withKey(before, edit.view, "groupBy", groupBy);
  return same ? next : withKey(next, edit.view, "groupOrder", undefined);
}

export function withView(before: unknown, edit: AddView | RenameView | SetViewType): unknown {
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

export function withoutView(before: unknown, index: number): unknown {
  if (!isRecord(before) || !Array.isArray(before["views"]) || before["views"].length < 2)
    return null;
  return { ...before, views: before["views"].filter((_, i) => i !== index) };
}

export function withOrder(before: unknown, edit: HideColumn | MoveColumn): unknown {
  const views = isRecord(before) ? before["views"] : null;
  const view: unknown = Array.isArray(views) ? views[edit.view] : null;
  const order = isRecord(view) ? view["order"] : null;
  if (!Array.isArray(order)) return null;
  const next = reordered(order, order, edit);
  return next && withKey(before, edit.view, "order", next);
}

export function withColumn(before: unknown, edit: AddColumn): unknown {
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

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Deep equality of parsed YAML; the order of the keys of a mapping does not matter. */
export function sameValue(a: unknown, b: unknown): boolean {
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
