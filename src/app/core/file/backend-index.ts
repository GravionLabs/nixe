/** The search index, backlinks, Bases and the vault health check. The calls are wrapped by `backend.ts`. */

import { loggedInvoke as invoke } from "../log/logged-invoke";
import type { HighlightKind } from "./backend-app";
import type { Done, GitAuthor } from "./backend-git";
import type { NoteRecord, NoteSummary, RootArg, WorkspaceNote } from "./backend-vault";

export interface IndexStatus {
  state: "idle" | "scanning" | "ready" | "error";
  done: number;
  total: number;
  notes: number;
  error: string | null;
  /** Why the vault is not watched: changes made outside the app are not picked up. */
  unwatched?: string | null;
}

/** A note with a frontmatter property and its value (`notes_by_property`). */
export interface PropertyMatch {
  /** Vault-relative path of the note. */
  path: string;
  title: string;
  value: unknown;
}

export interface Backlink {
  /** Vault-relative path of the note containing the link. */
  source: string;
  heading: string | null;
  block: string | null;
  alias: string | null;
  kind: "link" | "embed" | "markdown";
  /** 1-based line of the link in the source note. */
  line: number;
  /** The trimmed text of that line. */
  context: string;
}

/** A note close to another one, ranked in the Rust index. */
export interface RelatedNote {
  /** Vault-relative path. */
  path: string;
  title: string;
  score: number;
  /** Why it is related, strongest first: `links here`, `2 shared tags`, `both linked from X`. */
  reasons: string[];
}

/** A plain-text mention of the title or an alias of a note in another note. */
export interface UnlinkedMention {
  /** Vault-relative path of the note holding the mention. */
  source: string;
  /** 1-based line. */
  line: number;
  /** Byte range of the mention in that line. */
  start: number;
  end: number;
  /** The trimmed line. */
  context: string;
  /** The mention as written. */
  text: string;
}

export interface IndexedLink {
  target: string;
  heading: string | null;
  block: string | null;
  alias: string | null;
  kind: "link" | "embed" | "markdown";
  /** Vault-relative path of the target; null when missing or ambiguous. */
  resolved: string | null;
  line: number;
}

export interface SearchSnippet {
  /** 1-based line of the match. */
  line: number;
  /** The line around the match; matches are wrapped in \u0001 … \u0002. */
  text: string;
}

export interface SearchHit {
  /** Vault-relative path. */
  path: string;
  title: string;
  /** Modification time of the file, milliseconds since the Unix epoch. */
  modified: number;
  /** Matching lines of the note; `snippets` holds only the first few. */
  matches: number;
  snippets: SearchSnippet[];
  /** Name of the workspace root the note is in; set by a search over a workspace only (#117). */
  root?: string;
  /** Absolute path of that root; `path` is relative to it. */
  rootPath?: string;
  /** Set when the hit is a highlight file (#828): the source it marks; `title` is its name. */
  highlight?: SearchHitHighlight;
}

/** The highlight a search hit is, with its source (`root` name and `path` below that root). */
export interface SearchHitHighlight {
  id: string;
  kind: HighlightKind;
  root: string;
  path: string;
}

export interface BrokenLink {
  /** Vault-relative path of the note containing the link. */
  source: string;
  /** 1-based line of the link. */
  line: number;
  target: string;
  kind: "link" | "embed" | "markdown";
  /** The trimmed text of that line. */
  context: string;
}

export interface DuplicateGroup {
  name: string;
  paths: string[];
}

export interface HealthReport {
  brokenLinks: BrokenLink[];
  /** Links to a note without their heading or block id; `target` is `Note#Heading` or `Note#^id`. */
  missingAnchors: BrokenLink[];
  orphans: { path: string; title: string }[];
  duplicates: DuplicateGroup[];
  /** Vault-relative paths. */
  unusedAttachments: string[];
  /** Non-Markdown files above 5 MB, biggest first; size in bytes (#760). */
  largeAttachments: { path: string; size: number }[];
}

/** A `type: link` note whose address is dead (see `docs/links.md`). */
export interface DeadLink {
  source: string;
  url: string;
  /** `404`, `410`, `dns` or `timeout`. */
  reason: string;
  /** The closest Wayback Machine snapshot, when there is one. */
  snapshot: string | null;
  /** RFC 3339 time of the check. */
  checked: string;
}

/** Which tasks `tasks` lists; the default is every open task. */
export interface TaskFilter {
  /** Part of the task text, case-insensitive. */
  text?: string;
  /** Vault-relative path prefix of the note. */
  path?: string;
  /** Tags on the line of the task or in the frontmatter of its note; all must match. */
  tags?: string[];
  /** Also the done tasks. */
  done?: boolean;
}

/** A task of a note (index/tasks.rs `TaskRow`). */
export interface TaskRow {
  /** Vault-relative path of the note. */
  path: string;
  title: string;
  /** 1-based. */
  line: number;
  text: string;
  done: boolean;
  /** The nearest heading above the task. */
  heading: string | null;
  /** The line as it is in the note. */
  source: string;
}

export interface TagCount {
  tag: string;
  count: number;
}

export type PropertyType = "text" | "number" | "checkbox" | "date" | "list";

export interface PropertyCount {
  name: string;
  count: number;
  /** Mixed types are `text`. */
  type: PropertyType;
}

export interface PropertyValueCount {
  value: string;
  count: number;
}

export interface BaseColumn {
  /** The property id as written in the view's `order` (`file.name`, `status`, `note.status`). */
  id: string;
  label: string;
  /** The note property the column shows; null for a `file.` field and a formula. */
  property?: string | null;
}

/** The value of a `link` cell: `path` is the vault file the link names, `url` a web address. */
export interface BaseLink {
  text: string;
  path: string | null;
  url: string | null;
}

/**
 * A value of a row; `type` and `value` are null when there is none. The value of an `error` cell is
 * the message, that of a `link` cell a `BaseLink`.
 */
export interface BaseCell {
  /**
   * `html`: the value is the source as the base wrote it, not cleaned. `image`: the value is a
   * `BaseImage`. `icon`: the value is the name of a Lucide icon.
   */
  type:
    | "text"
    | "number"
    | "checkbox"
    | "date"
    | "list"
    | "link"
    | "html"
    | "image"
    | "icon"
    | "error"
    | null;
  value: unknown;
}

/**
 * The value of an `image` cell: `text` is the path in the vault or the address, the source of the
 * formula when it names no image; `image` is what may be loaded.
 */
export interface BaseImage {
  text: string;
  image: BaseCover | null;
}

export interface BaseRow {
  /** Vault-relative path of the file. */
  path: string;
  /** The file is an indexed note; the cells of any other file (an attachment, a base) are read-only. */
  note: boolean;
  /** One cell per column, in their order. */
  cells: BaseCell[];
  /** The cover of the card; null in a table and without an image that can be shown. */
  cover: BaseCover | null;
}

/** A cover image: a vault-relative `path`, a web address (`url`) or a hex `color`. */
export interface BaseCover {
  type: "path" | "url" | "color";
  value: string;
}

/** The settings of a `cards` view (bases/cards.rs `BaseCards`). */
export interface BaseCards {
  /** Whether the cards have a cover. */
  image: boolean;
  imageFit: "cover" | "contain";
  /** The height of the cover as a multiple of its width. */
  imageAspectRatio: number;
  /** The width of a card in pixels. */
  cardSize: number;
}

/** The settings of a `list` view (bases/list.rs `BaseList`). */
export interface BaseList {
  markers: "bullet" | "number" | "none";
  /** Whether the further values are indented items of their own. */
  indentProperties: boolean;
  /** Divides the values that follow the main text, as written. */
  separator: string;
}

/** The settings of a `kanban` view (bases/kanban.rs `BaseKanban`). */
export interface BaseKanban {
  /** Whether the cards have a cover. */
  image: boolean;
  imageFit: "cover" | "contain";
  /** The height of the cover as a multiple of its width. */
  imageAspectRatio: number;
  /** The width of a column in pixels. */
  columnWidth: number;
}

/** The summary of a column of a base table (bases/result.rs `BaseSummary`). */
export interface BaseSummary {
  /** The name of the built-in summary. */
  name: string;
  /** Empty without a value that fits the summary. */
  value: BaseCell;
}

/** One group of a grouped base table. */
export interface BaseGroup {
  /** The value the rows of the group share. */
  value: BaseCell;
  /** How many of the rows belong to it; they follow those of the groups before it. */
  rows: number;
  /** The summaries of those rows, as `BaseResult.summaries`. */
  summaries?: (BaseSummary | null)[] | null;
}

export interface BaseGrouping {
  /** The header of the property the rows are grouped by. */
  label: string;
  groups: BaseGroup[];
}

/** A view of a `.base` file (bases/mod.rs `BaseView`). */
export interface BaseView {
  name: string | null;
  /** `table`, `cards`, `list`, `kanban`, … */
  type: string;
}

/** A property and a direction rows are sorted by (bases/arrange.rs `SortKey`). */
export interface BaseSort {
  property: string;
  direction: "ASC" | "DESC";
}

/** The answer to a view of a `.base` file (bases/mod.rs `BaseResult`). */
export interface BaseResult {
  view: string | null;
  columns: BaseColumn[];
  /** In the order they show: group by group when the view groups them. */
  rows: BaseRow[];
  grouping: BaseGrouping | null;
  /** One entry per column over all rows; null when no column of a table has a summary. */
  summaries?: (BaseSummary | null)[] | null;
  /** Set for a view of type `cards`. */
  cards: BaseCards | null;
  /** Set for a view of type `list`. */
  list?: BaseList | null;
  /** Set for a view of type `kanban`. */
  kanban?: BaseKanban | null;
  /** Parts of the file that are not supported yet and therefore not applied. */
  unsupported: string[];
}

/** Where a mind map starts: a note (`root` is the folder of its root) or a search query. */
export type MindMapStart = { note: { root: string; path: string } } | { query: string };

/** A node of a mind map; `rootPath` and `path` are null for the topic of a query. */
export interface MindMapNode {
  kind: "topic" | "note" | "heading";
  label: string;
  rootPath: string | null;
  path: string | null;
  heading: string | null;
  children: MindMapNode[];
}

export interface MindMap {
  root: MindMapNode;
  /** Something was left out because of a limit. */
  truncated: boolean;
}

/** A node of the vault graph (index/graph.rs `GraphNode`). */
export interface GraphNode {
  /** Position of its root in `VaultGraph.roots`. */
  root: number;
  /** Relative to that root; null for an unresolved target. */
  path: string | null;
  /** Title of a note, name of an attachment, written target of an unresolved link. */
  title: string;
  kind: "note" | "attachment" | "unresolved";
  tags: string[];
}

export interface VaultGraph {
  roots: RootArg[];
  nodes: GraphNode[];
  /** `[source, target]`, positions in `nodes`. */
  edges: [number, number][];
}

/** A note that matches a graph filter; `root` is the position of its root in the sent roots. */
export interface GraphMatch {
  root: number;
  path: string;
}

/** Emitted with an `IndexStatus` while the vault index is built. */
export const INDEX_EVENT = "index-status";
/**
 * Emitted with the `VaultChange[]` a scan found after events of the watcher were lost or could not be
 * applied. The list may be incomplete: the tree and the open tabs are read again.
 */
export const VAULT_RESCANNED_EVENT = "vault-rescanned";

/** A tag or a parent of a nested tag (index/tags.rs `TagTreeRow`). */
export interface TagTreeRow {
  tag: string;
  /** The notes with exactly this tag. */
  count: number;
  /** The notes with this tag or a tag below it, each once. */
  total: number;
}

/** What the rename of a tag did (vault/retag.rs `Renamed`); all paths are vault-relative. */
export interface TagRenamed {
  /** The number of changed notes. */
  notes: number;
  paths: string[];
  /** Notes that were left as they are. */
  skipped: { path: string; reason: string }[];
}

export const indexBackend = {
  /** Every tag of the vault with the number of notes using it, most used first. */
  tags: () => invoke<TagCount[]>("tags"),
  /** Every tag and every parent of a nested tag, a parent before its children. */
  tagTree: () => invoke<TagTreeRow[]>("tag_tree"),
  /**
   * Renames a tag and the ones nested below it in every note, as one operation; rejects, with
   * nothing written, when `to` is no tag. Only `TagRenameService` calls it.
   */
  renameTag: (from: string, to: string, author?: GitAuthor) =>
    invoke<Done<TagRenamed>>("rename_tag", { from, to, ...author }),
  /**
   * The property names of the notes with the number of notes that have each and the type of its
   * values, most used first; `folder` limits it to the notes in it and below.
   */
  properties: (folder?: string) =>
    invoke<PropertyCount[]>("properties", { folder: folder ?? null, property: null }),
  /** The distinct values of a property with their counts, most used first (at most 200). */
  propertyValues: (name: string) =>
    invoke<PropertyValueCount[]>("properties", { folder: null, property: name }),
  /** The tasks of the vault, sorted by path and line, without those of the template folder. */
  tasks: (filter: TaskFilter = {}) => invoke<TaskRow[]>("tasks", { filter }),
  /** Starts the background scan of the vault index; returns at once. */
  indexStart: (root: string) => invoke<void>("index_start", { root }),
  indexStatus: () => invoke<IndexStatus>("index_status"),
  notes: () => invoke<NoteSummary[]>("notes"),
  backlinks: (path: string) => invoke<Backlink[]>("backlinks", { path }),
  /**
   * The notes of the vault index with the frontmatter property `key`, sorted by path; with `value`
   * only those whose value equals it (case-insensitive) or, for a list, contains it.
   */
  notesByProperty: (key: string, value: string | null = null) =>
    invoke<PropertyMatch[]>("notes_by_property", { key, value }),
  /** Notes close to the note, nearest first, each with the reasons. */
  relatedNotes: (path: string) => invoke<RelatedNote[]>("related_notes", { path }),
  /** Plain-text mentions of the title or an alias of the note, computed on demand. */
  unlinkedMentions: (path: string) => invoke<UnlinkedMention[]>("unlinked_mentions", { path }),
  /** Turns a mention into a `[[link]]` to `target` (both vault-relative paths). */
  linkMention: (target: string, mention: UnlinkedMention) =>
    invoke<void>("link_mention", {
      source: mention.source,
      target,
      line: mention.line,
      start: mention.start,
      end: mention.end,
      text: mention.text,
    }),
  /** Metadata of one indexed note (vault-relative path); null when it is not indexed. */
  noteMeta: (path: string) => invoke<NoteRecord | null>("note_meta", { path }),
  searchNotes: (query: string) => invoke<SearchHit[]>("search_notes", { query }),
  /** Brings the index of every root up to date; resolves when all are done (#117). */
  workspaceIndex: (roots: RootArg[]) => invoke<void>("workspace_index", { roots }),
  /** Search over all roots; each hit names its root. `root:name` in the query narrows it. */
  searchWorkspace: (roots: RootArg[], query: string) =>
    invoke<SearchHit[]>("search_workspace", { roots, query }),
  /** The notes of all roots, for the quick switcher. */
  workspaceNotes: (roots: RootArg[]) => invoke<WorkspaceNote[]>("workspace_notes", { roots }),
  /** The tree around a note or a search query, `depth` 1 to 4; rejects for an unknown note. */
  mindMap: (roots: RootArg[], start: MindMapStart, depth: number) =>
    invoke<MindMap>("mind_map", { roots, start, depth }),
  /** The notes of all roots with their links; for one folder, send it as the only root. */
  vaultGraph: (roots: RootArg[]) => invoke<VaultGraph>("vault_graph", { roots }),
  /** Every note that matches the search syntax, unlimited; an empty query matches none. */
  graphMatches: (roots: RootArg[], query: string) =>
    invoke<GraphMatch[]>("graph_matches", { roots, query }),
  /** The views of the text of a `.base` file. */
  baseViews: (source: string) => invoke<BaseView[]>("base_views", { source }),
  /**
   * The table of a view (null: the first table view) of the `.base` file with the text `source`,
   * answered from the index; rejects with a message for invalid YAML or another view type.
   * `view` is an index into `baseViews`; `sort` comes before the sort of the view. `thisFile` is
   * the vault-relative file `this` refers to in expressions.
   */
  baseQuery: (
    source: string,
    view: number | null = null,
    sort: BaseSort | null = null,
    thisFile: string | null = null,
  ) => invoke<BaseResult>("base_query", { source, view, sort, thisFile }),
  /** Health report of the indexed vault; `exclude` lists vault-relative folders to leave out. */
  vaultHealth: (exclude: string[]) => invoke<HealthReport>("vault_health", { exclude }),
  /** Requests the address of every link note (network); `force` ignores results of the last 7 days. */
  checkDeadLinks: (root: string, exclude: string[], force: boolean) =>
    invoke<DeadLink[]>("check_dead_links", { root, exclude, force }),
};
