import type { ViewCell, ViewRow } from "./base-rows";

/** A further value of an item, with the header of its column. */
export interface ListProperty {
  label: string;
  cell: ViewCell;
}

/** One entry of the list: a file of the vault. */
export interface ListItem {
  key: string;
  /** The value of the first column, or the name of the file, which opens it. */
  main: ViewCell;
  /** The further columns that have a value for the file. */
  rest: ListProperty[];
}

/** The items of a group; the only section, without a heading, when the view does not group. */
export interface ListSection {
  key: string;
  group: ViewRow["group"];
  items: ListItem[];
}

/** A checkbox and an error are values, an empty text is none. */
export const hasValue = (cell: ViewCell): boolean =>
  cell.text !== "" || cell.checked !== null || cell.failed;

const fileCell = (row: ViewRow): ViewCell => ({
  text: row.title,
  checked: null,
  note: row.path,
  url: null,
  html: null,
  image: null,
  icon: null,
  failed: false,
  edit: null,
});

/** The sections of a list view; `labels` are the headers of the columns, in their order. */
export function listSections(rows: ViewRow[], labels: readonly string[]): ListSection[] {
  const sections: ListSection[] = [];
  for (const row of rows) {
    if (row.group) {
      sections.push({ key: row.key, group: row.group, items: [] });
      continue;
    }
    if (!sections.length) sections.push({ key: "all", group: null, items: [] });
    const [first, ...others] = row.cells;
    sections.at(-1)!.items.push({
      key: row.key,
      main: first && hasValue(first) ? first : fileCell(row),
      rest: others.flatMap((cell, i) =>
        hasValue(cell) ? [{ label: labels[i + 1] ?? "", cell }] : [],
      ),
    });
  }
  return sections;
}

/** `separator` as it stands between two values: a blank follows it. */
export function spaced(separator: string): string {
  return /\s$/.test(separator) ? separator : `${separator} `;
}
