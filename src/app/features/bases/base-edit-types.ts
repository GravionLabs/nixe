import type { FilterCondition } from "./base-filter";

/** The column `order` starts with when the view had none: the only column it showed. */
export const FILE_NAME = "file.name";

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

/** Sets the `type` of a view: a table, cards, a list or a board. */
export interface SetViewType {
  kind: "setViewType";
  view: number;
  type: "table" | "cards" | "list" | "kanban";
}

/**
 * Sets the property of `groupBy` of a view (#2147); a new `groupBy` is ascending, an existing
 * `direction` stays. Another property than before removes `groupOrder`.
 */
export interface SetGroupBy {
  kind: "setGroupBy";
  view: number;
  /** A property name, a `file.` field or `formula.<name>`, as an entry of `order`. */
  property: string;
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
  | SetGroupBy
  | DeleteView;

/**
 * Why a text was refused: `invalid` YAML, or a file written in a form the writer does not change
 * (a flow list with comments inside, `views` that is no list, an anchor, …).
 */
export type BaseEditRefusal = "invalid" | "unsupported";

export type BaseEditResult = { text: string } | { refused: BaseEditRefusal };

/** A place in the text and what is inserted there; `end` replaces the text up to there. */
export interface Insertion {
  at: number;
  text: string;
  end?: number;
}
