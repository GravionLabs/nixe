import { isMap, isScalar, parseDocument } from "yaml";

import type { SortEntry } from "./base-edit-types";
import { isRecord } from "./base-edit-verify";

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
