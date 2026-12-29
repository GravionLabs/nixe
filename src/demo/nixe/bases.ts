// Bases of the demo vault, as `base_views` and `base_query` answer (src-tauri/src/bases/): table,
// cards and list views, grouped by a property; only a `type == "…"` filter is applied.
import { parse } from "yaml";

import { cellText } from "../../app/core/bases/cell-text";
import type {
  BaseCell,
  BaseResult,
  BaseRow,
  BaseSort,
  BaseView,
} from "../../app/core/file/backend";
import type { DemoVault } from "./vault";

interface DemoBase {
  filters?: unknown;
  formulas?: unknown;
  properties?: Record<string, { displayName?: string }>;
  views?: DemoView[];
}

interface DemoView {
  type?: string;
  name?: string;
  order?: string[];
  groupBy?: string | { property?: string; direction?: string };
  image?: string;
  imageAspectRatio?: number;
  cardSize?: number;
  columnWidth?: number;
  groupOrder?: unknown[];
  markers?: "bullet" | "number" | "none";
  indentProperties?: boolean;
  separator?: string;
}

/** The one filter the demo applies, that of the Links view: `type == "link"`. */
const TYPE_FILTER = /^type == "([^"]+)"$/;

const stem = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");

const key = (id: string): string => id.replace(/^note\./, "");

function demoCell(value: unknown): BaseCell {
  if (value === undefined || value === null) return { type: null, value: null };
  if (Array.isArray(value)) return { type: "list", value };
  if (typeof value === "number") return { type: "number", value };
  if (typeof value === "boolean") return { type: "checkbox", value };
  return { type: "text", value };
}

function frontmatter(vault: DemoVault, path: string): Record<string, unknown> {
  const found = /^---\n([\s\S]*?)\n---\n/.exec(vault.read(`${vault.root}/${path}`));
  return ((found ? parse(found[1]!) : null) ?? {}) as Record<string, unknown>;
}

export function demoBaseViews(source: string): BaseView[] {
  const base = (parse(source) ?? {}) as DemoBase;
  return (base.views ?? []).map((v) => ({ name: v.name ?? null, type: v.type ?? "" }));
}

/** The rows group by group, the group without a value last; with `order` in its order. */
function grouped(
  rows: { row: BaseRow; group: BaseCell }[],
  by: NonNullable<DemoView["groupBy"]>,
  label: (id: string) => string,
  order?: unknown[],
): Pick<BaseResult, "rows" | "grouping"> {
  const property = typeof by === "string" ? by : (by.property ?? "");
  const direction = typeof by !== "string" && by.direction === "DESC" ? -1 : 1;
  const written = !/^(formula|file)\./.test(property);
  const groups = new Map<string, { value: BaseCell; rows: BaseRow[]; write?: unknown }>();
  for (const value of (order ?? []).map(demoCell)) groups.set(cellText(value), { value, rows: [] });
  for (const { row, group } of rows) {
    const text = cellText(group);
    if (!groups.has(text) && !order) groups.set(text, { value: group, rows: [] });
    const found = groups.get(text);
    // The value to write into a moved card is that of the first note.
    if (found && !found.rows.length) found.write = group.value;
    found?.rows.push(row);
  }
  const entries = [...groups];
  if (!order)
    entries.sort(([a], [b]) => (a && b ? direction * a.localeCompare(b) : a ? -1 : b ? 1 : 0));
  const ordered = entries.map(([, group]) => group);
  return {
    rows: ordered.flatMap((group) => group.rows),
    grouping: {
      label: label(property),
      property: written ? key(property) : null,
      groups: ordered.map((group) => ({
        value: group.value,
        rows: group.rows.length,
        ...(written && { write: group.write ?? group.value.value }),
      })),
    },
  };
}

/**
 * The view at `index` (default: the first table view) with `file.name` and note properties; only a
 * clicked column sorts and nothing is limited. A cards view needs a `type == "…"` filter (the Links
 * view); a `groupOrder` counts for a kanban view only.
 */
export function demoBaseQuery(
  vault: DemoVault,
  source: string,
  index: number | null,
  sort: BaseSort | null,
): BaseResult {
  const base = (parse(source) ?? {}) as DemoBase;
  const type = TYPE_FILTER.exec(String(base.filters))?.[1];
  const wanted = (v: DemoView) =>
    v.type === "table" ||
    v.type === "list" ||
    v.type === "kanban" ||
    (type !== undefined && v.type === "cards");
  const view =
    index === null
      ? (base.views?.find((v) => v.type === "table") ?? base.views?.find(wanted))
      : base.views?.[index];
  if (!view || !wanted(view)) throw "The base defines no table view.";
  const ids = (view.order ?? []).filter((id) => !/^(formula\.|file\.(?!name$))/.test(id));
  if (ids.length === 0) ids.push("file.name");
  const label = (id: string): string => base.properties?.[id]?.displayName ?? key(id);
  const by = view.groupBy;
  const groupProperty = typeof by === "string" ? by : (by?.property ?? "");
  const rows = vault.notePaths().flatMap((path) => {
    const values = frontmatter(vault, path);
    if (type !== undefined && values["type"] !== type) return [];
    const image = view.image ? values[key(view.image)] : undefined;
    const row: BaseRow = {
      path,
      note: true,
      cover:
        typeof image !== "string"
          ? null
          : /^https?:/.test(image)
            ? { type: "url", value: image }
            : image.startsWith("#")
              ? { type: "color", value: image }
              : null,
      cells: ids.map((id): BaseCell =>
        id === "file.name" ? { type: "text", value: stem(path) } : demoCell(values[key(id)]),
      ),
    };
    return [{ row, group: demoCell(values[key(groupProperty)]) }];
  });
  const column = sort ? ids.indexOf(sort.property) : -1;
  if (column >= 0) {
    const direction = sort?.direction === "DESC" ? -1 : 1;
    const text = (row: BaseRow) => cellText(row.cells[column]!);
    rows.sort((a, b) => direction * text(a.row).localeCompare(text(b.row)));
  }
  return {
    view: view.name ?? null,
    columns: ids.map((id) => ({
      id,
      label: label(id),
      property: id.startsWith("file.") ? null : key(id),
    })),
    ...(by
      ? grouped(rows, by, label, view.type === "kanban" ? view.groupOrder : undefined)
      : { rows: rows.map((r) => r.row), grouping: null }),
    cards:
      view.type === "cards"
        ? {
            image: view.image !== undefined,
            imageFit: "cover",
            imageAspectRatio: view.imageAspectRatio ?? 1,
            cardSize: view.cardSize ?? 200,
          }
        : null,
    kanban:
      view.type === "kanban"
        ? {
            image: view.image !== undefined,
            imageFit: "cover",
            imageAspectRatio: view.imageAspectRatio ?? 1,
            columnWidth: view.columnWidth ?? 260,
          }
        : null,
    list:
      view.type === "list"
        ? {
            markers: view.markers ?? "bullet",
            indentProperties: view.indentProperties ?? false,
            separator: view.separator ?? ",",
          }
        : null,
    unsupported: (["filters", "formulas"] as const).filter(
      (k) => base[k] !== undefined && !(k === "filters" && type !== undefined),
    ),
  };
}

export const baseAnswers = (vault: DemoVault) => ({
  base_views: (a?: Record<string, unknown>): BaseView[] => demoBaseViews(String(a?.["source"])),
  base_query: (a?: Record<string, unknown>): BaseResult =>
    demoBaseQuery(
      vault,
      String(a?.["source"]),
      (a?.["view"] as number | null | undefined) ?? null,
      (a?.["sort"] as BaseSort | null | undefined) ?? null,
    ),
});
