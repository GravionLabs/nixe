import { hasValue } from "./base-list";
import type { ViewRow } from "./base-rows";

/** A column of the board. */
export interface KanbanColumn {
  key: string;
  /** Its value and the number of its cards; null for the only column of a view without groups. */
  group: ViewRow["group"];
  cards: ViewRow[];
}

/** The first column is the title of the card, the others stand below it. */
function card(row: ViewRow, labels: readonly string[]): ViewRow {
  const [first, ...others] = row.cells;
  return {
    ...row,
    title: first && hasValue(first) ? first.text : row.title,
    properties: others.map((cell, i) => ({ label: labels[i + 1] ?? "", cell })),
  };
}

/**
 * The columns of the board, made of the rows with the headings of their groups; `labels` are the
 * headers of the columns of the view. A group without rows is an empty column.
 */
export function kanbanColumns(rows: ViewRow[], labels: readonly string[]): KanbanColumn[] {
  const columns: KanbanColumn[] = [];
  for (const row of rows) {
    if (row.group) {
      columns.push({ key: row.key, group: row.group, cards: [] });
      continue;
    }
    if (!columns.length) columns.push({ key: "all", group: null, cards: [] });
    columns.at(-1)!.cards.push(card(row, labels));
  }
  return columns;
}
