import type {
  BaseCell,
  BaseCover,
  BaseGroup,
  BaseImage,
  BaseLink,
  BaseResult,
  BaseSummary,
} from "../../core/file/backend";
import { basename, isMarkdownPath } from "../../core/markdown/paths";
import { cellEditor, cellOfValue, type CellEditor } from "./cell-edit";
import { cellText } from "../../core/bases/cell-text";
import { baseText } from "./base-texts";

/** The column whose cells open the file of the row. */
export const FILE_NAME = "file.name";

export interface ViewCell {
  text: string;
  /** Set for a checkbox property: the cell shows a box instead of the text. */
  checked: boolean | null;
  /** The file a click opens, relative to the vault: a note, or the file of the row. */
  note: string | null;
  /** The address a click opens outside the app. */
  url: string | null;
  /** Set for HTML of a formula: the cell shows it instead of the text, which is its source. */
  html: HtmlValue | null;
  /** Set for an image of a formula: the cell shows it instead of the text. */
  image: BaseCover | null;
  /** Set for an icon of a formula, its name: the cell shows the icon instead of the text. */
  icon: string | null;
  /** The cell could not be evaluated; the text says why. */
  failed: boolean;
  /** Set for a cell of a note property that can be edited in the table. */
  edit: CellEdit | null;
}

/** HTML as the base wrote it, not cleaned: only `BaseHtmlComponent` puts it into the page. */
export interface HtmlValue {
  source: string;
  /** The file of the row, relative to the vault: links and images are those of this note. */
  path: string;
}

export interface CellEdit {
  editor: CellEditor;
  property: string;
  label: string;
  value: unknown;
}

/** A value that was edited in the table and that the shown result does not hold yet. */
export interface Edited {
  value: unknown;
  /** The writes that are under way. */
  pending: number;
}

export const editKey = (path: string, property: string): string => `${path}\n${property}`;

/** What the cover box of a card shows; both are null for the placeholder. */
export interface ViewCover {
  image: string | null;
  color: string | null;
}

/** The summary of a column as the table shows it. */
export interface ViewSummary {
  name: string;
  cell: ViewCell;
}

/** A row of the table or a card: a file of the vault, or the heading of a group. */
export interface ViewRow {
  key: string;
  /** Set for the heading of a group. */
  group: {
    label: string;
    value: string;
    count: number;
    /** One entry per column; null without summaries. */
    summaries: (ViewSummary | null)[] | null;
  } | null;
  cells: ViewCell[];
  /** The file of the row, relative to the vault; empty for a heading. */
  path: string;
  /** The name of the note without its extension, of another file with it: the title of its card. */
  title: string;
  /** The values a card lists: every column but the name of the note, which is its title. */
  properties: { label: string; cell: ViewCell }[];
  cover: BaseCover | null;
}

/**
 * The rows of the table, the cards or the list of `result`, with the headings of its groups. `edited` holds
 * the values the result does not show yet; `readOnly` cells (the reading view) get no editor.
 */
export function viewRows(
  result: BaseResult,
  edited: ReadonlyMap<string, Edited>,
  readOnly: boolean,
): ViewRow[] {
  const columnCells = result.columns.map((column, i) =>
    column.property ? result.rows.flatMap((row) => row.cells[i] ?? []) : [],
  );
  const rows: ViewRow[] = result.rows.map((row) => {
    const name = basename(row.path);
    const title = row.note ? name.replace(/\.[^.]*$/, "") : name;
    const cells = row.cells.map((cell, i) => {
      const column = result.columns[i];
      const property = column?.property;
      const change = property ? edited.get(editKey(row.path, property)) : undefined;
      const shown = change ? cellOfValue(change.value) : cell;
      const view = viewCell(shown, row.path, column?.id === FILE_NAME);
      // A file that is no note has no properties to write.
      if (!column || !property || !row.note) return view;
      const editor = readOnly ? null : cellEditor(property, shown, columnCells[i] ?? []);
      if (editor) {
        const label = baseText.cellLabel(column.label, title);
        view.edit = { editor, property, label, value: shown.value };
      }
      return view;
    });
    return {
      key: `note ${row.path}`,
      group: null,
      cells,
      path: row.path,
      title,
      properties: result.columns.flatMap((column, i) => {
        const cell = cells[i];
        return cell && column.id !== FILE_NAME ? [{ label: column.label, cell }] : [];
      }),
      cover: row.cover,
    };
  });
  const grouping = result.grouping;
  if (!grouping) return rows;
  let start = 0;
  return grouping.groups.flatMap((group, i) => [
    groupRow(grouping.label, group, i),
    ...rows.slice(start, (start += group.rows)),
  ]);
}

function groupRow(label: string, group: BaseGroup, index: number): ViewRow {
  return {
    key: `group ${index}`,
    group: {
      label,
      value: cellText(group.value) || baseText.noValue(),
      count: group.rows,
      summaries: viewSummaries(group.summaries),
    },
    cells: [],
    path: "",
    title: "",
    properties: [],
    cover: null,
  };
}

/** The summaries of `BaseResult` or of one of its groups; null without any. */
export function viewSummaries(
  summaries: (BaseSummary | null)[] | null | undefined,
): (ViewSummary | null)[] | null {
  return (
    summaries?.map(
      (summary) => summary && { name: summary.name, cell: viewCell(summary.value, "", false) },
    ) ?? null
  );
}

/** `path` is the file of the row, which the cell opens when it is `itsName`. */
function viewCell(cell: BaseCell, path: string, itsName: boolean): ViewCell {
  const link = cell.type === "link" ? (cell.value as BaseLink) : null;
  // Only notes open in a tab; a link to another file or to no file is text.
  const linked = link?.path && isMarkdownPath(link.path) ? link.path : null;
  const text = cellText(cell);
  return {
    text,
    checked: cell.type === "checkbox" ? cell.value === true : null,
    note: itsName ? path : linked,
    url: link?.url ?? null,
    html: cell.type === "html" ? { source: text, path } : null,
    image: cell.type === "image" ? (cell.value as BaseImage).image : null,
    icon: cell.type === "icon" ? text : null,
    failed: cell.type === "error",
    edit: null,
  };
}
