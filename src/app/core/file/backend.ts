import { loggedInvoke as invoke } from "../log/logged-invoke";
import type { CssFile } from "../appearance/appearance-core";

export interface DirEntry {
  name: string;
  path: string;
  isDir: boolean;
  /** Directory contains an Azure DevOps `.order` file. */
  hasOrder: boolean;
  /** Last modification in milliseconds since the epoch; 0 when unknown. */
  modified: number;
}

export interface IndexStatus {
  state: "idle" | "scanning" | "ready" | "error";
  done: number;
  total: number;
  notes: number;
  error: string | null;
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

/** A folder of the workspace a search or the quick switcher covers. */
export interface RootArg {
  path: string;
  name: string;
}

/** A note of a workspace, with its root. */
export interface WorkspaceNote extends NoteSummary {
  root: string;
  rootPath: string;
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
  orphans: { path: string; title: string }[];
  duplicates: DuplicateGroup[];
  /** Vault-relative paths. */
  unusedAttachments: string[];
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

export interface NoteSummary {
  /** Vault-relative path. */
  path: string;
  title: string;
  aliases: string[];
}

/** Where a new note goes, from `.obsidian/app.json`. */
export interface NewNoteLocation {
  location: "root" | "current" | "folder";
  /** Vault-relative folder for `folder`; empty otherwise. */
  folder: string;
}

/** A way to store a folder as `$Name/rest` in place of its absolute path. */
export interface VariableChoice {
  name: string;
  /** What would be stored: `$Name/rest`. */
  template: string;
  /** The absolute path it resolves to on this device. */
  resolved: string;
}

/** How a link to a note is written (`newLinkFormat` of `.obsidian/app.json`). */
export interface LinkFormat {
  format: "shortest" | "relative" | "absolute";
}

/** `.obsidian/daily-notes.json`; a key it does not set is null. */
export interface DailyNotesConfig {
  folder: string | null;
  format: string | null;
  template: string | null;
}

/** A `folders` or `files` entry of `.nixe/config.json`: the path, and what belongs into it. */
export interface LayoutEntry {
  path: string;
  description: string | null;
  /** The folder or file does not exist (the entry is kept and reported). */
  missing: boolean;
}

/** `language`, `folders` and `files` of `.nixe/config.json`; empty without the file. */
export interface VaultLayout {
  language: string | null;
  folders: Record<string, LayoutEntry>;
  files: Record<string, LayoutEntry>;
}

/** What the import of `.obsidian/` into `.nixe/` did when the vault was opened (#441). */
export interface ImportReport {
  /** The files written into `.nixe/`. */
  written: string[];
  /** The `.obsidian/` files the values came from. */
  sources: string[];
  /** What went wrong; the app works on with the fallback. */
  warnings: string[];
}

/** A setting that Obsidian also has, read from the vault (`.nixe/config.json` first). */
export interface ObsidianSetting {
  id: string;
  label: string;
  /** The value in effect; null when the file does not set it. */
  value: string | null;
  /** The file it comes from, vault-relative. */
  source: string;
}

export interface TagCount {
  tag: string;
  count: number;
}

/** A note whose links a rename rewrites. */
export interface RelinkChange {
  /** Vault-relative path of the note after the rename. */
  path: string;
  /** Number of links changed in it. */
  links: number;
}

/** What deleting a collection of links would meet (#681). */
export interface CollectionContents {
  /** Nothing is in it, apart from an empty `.archive/`. */
  empty: boolean;
  /** The names that the parent folder has already; with one of them nothing can move. */
  clashes: string[];
}

/** An entry that moved; both paths relative to the vault. */
export interface MovedEntry {
  from: string;
  to: string;
}

/** What the note composer does to a note (#113). */
export type ComposeAction = "create" | "append" | "update" | "trash";

export interface ReplaceOptions {
  find: string;
  replace: string;
  regex: boolean;
  caseSensitive: boolean;
  wholeWord: boolean;
}

export interface Replacement {
  /** 0-based number of the match in its note. */
  index: number;
  /** 1-based line where the match starts. */
  line: number;
  before: string;
  after: string;
}

export interface NoteReplacements {
  /** Vault-relative path. */
  path: string;
  /** Matches in the note, also those beyond the listed ones. */
  count: number;
  replacements: Replacement[];
}

export interface ReplaceExclusions {
  notes: string[];
  /** `[note, match index]`. */
  matches: [string, number][];
}

export interface ReplaceApplied {
  notes: number;
  replacements: number;
  paths: string[];
}

export interface ComposeChange {
  /** Vault-relative path. */
  path: string;
  action: ComposeAction;
  /** Number of links rewritten in the note. */
  links: number;
}

/** The text an extraction moves: a selection (UTF-16 offsets and its text) or a heading's section. */
export type ExtractWhat =
  | { kind: "selection"; start: number; end: number; expected: string }
  | { kind: "heading"; line: number };

export interface NoteRecord {
  path: string;
  title: string;
  links: IndexedLink[];
}

export interface GitChange {
  /** Vault-relative path. */
  path: string;
  kind: "added" | "modified" | "deleted";
  /** A new note Git does not track yet; only the working-tree status sets it. */
  untracked?: boolean;
  /** The other half of a rename or move: the new path on the deleted note, the old on the added. */
  pair?: string;
}

/** A branch that waits for review (#108). */
export interface ReviewBranch {
  /** Without the remote name: `claude/tidy-inbox`. */
  name: string;
  /** The tip commit; the revision for the changes and the "after" text. */
  tip: string;
  /** Only on a remote, not a local branch. */
  remote: boolean;
  author: string;
  /** Seconds since the epoch. */
  time: number;
  /** Commit messages the branch is ahead by, newest first. */
  messages: string[];
  ahead: number;
  notes: number;
}

/** The notes a branch changed against its merge base with HEAD. */
export interface ReviewChanges {
  /** The merge base: the "before" side of every note. */
  base: string;
  changes: GitChange[];
}

/** One block of changed lines of a note of a review branch (#109). */
export interface ReviewHunk {
  index: number;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** The lines of the merge base. */
  old: string;
  /** The lines of the branch. */
  new: string;
}

export interface HunkDecision {
  index: number;
  accept: boolean;
  /** The edited replacement; absent takes the lines of the branch. */
  text?: string;
}

export interface NoteDecision {
  path: string;
  /** For a note without hunks. */
  accepted: boolean;
  hunks: HunkDecision[];
  /** How a conflicting note ends. */
  resolve?: "mine" | "branch";
}

/** A note that cannot be merged cleanly: both versions (null = deleted). */
export interface ReviewConflict {
  path: string;
  mine: string | null;
  branch: string | null;
}

export interface ReviewOutcome {
  commit: string | null;
  applied: string[];
  conflicts: ReviewConflict[];
  branchDeleted: boolean;
  warning: string | null;
}

/** What one sync did. */
export interface SyncReport {
  committed: boolean;
  pulled: boolean;
  pushed: boolean;
  /** HEAD before the pull when it brought changes: where "what changed since the sync" starts. */
  pulledFrom?: string | null;
  /** Vault-relative notes that both sides changed; each kept both versions. */
  conflicts: string[];
}

/** A note changed on two sides: the original holds the remote text, the copy the local text. */
export interface ConflictPair {
  original: string;
  copy: string;
}

export interface GitStatus {
  /** Null on a detached HEAD. */
  branch: string | null;
  changes: GitChange[];
  ahead: number;
  behind: number;
  /** Whether the repository has a remote to sync with. */
  hasRemote: boolean;
}

/** One commit of the vault log. */
export interface VaultCommit {
  id: string;
  author: string;
  /** Seconds since the epoch. */
  time: number;
  message: string;
}

/** One commit that touched a note. */
export interface HistoryEntry {
  id: string;
  author: string;
  /** Seconds since the epoch. */
  time: number;
  message: string;
  /** The note's path in this commit (differs after a rename). */
  path: string;
  parent: string | null;
  /** The note's path in the parent commit. */
  parentPath: string;
  /** The kind of vault operation (`rename`, `move`, `delete`, `merge`, `extract`) that wrote the commit. */
  operation: string | null;
}

/** The Git author of the settings, used when the Git config names none. */
export interface GitAuthor {
  name: string | null;
  email: string | null;
}

/** A vault operation that one Git commit holds (#241). */
export interface VaultOperation {
  id: string;
  kind: string;
  /** First line of the commit message, e.g. `rename: A -> B, links in 9 notes`. */
  message: string;
}

/** A note that a recent commit deleted. */
export interface DeletedNote {
  path: string;
  /** The commit that deleted it. */
  id: string;
  /** The parent of that commit: the last version of the note. */
  parent: string;
  author: string;
  time: number;
  message: string;
}

/** A note that a recent commit added or changed. */
export interface RecentNote {
  path: string;
  id: string;
  author: string;
  time: number;
  message: string;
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
  type: "text" | "number" | "checkbox" | "date" | "list" | "link" | "error" | null;
  value: unknown;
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

/** One group of a grouped base table. */
export interface BaseGroup {
  /** The value the rows of the group share. */
  value: BaseCell;
  /** How many of the rows belong to it; they follow those of the groups before it. */
  rows: number;
}

export interface BaseGrouping {
  /** The header of the property the rows are grouped by. */
  label: string;
  groups: BaseGroup[];
}

/** A view of a `.base` file (bases/mod.rs `BaseView`). */
export interface BaseView {
  name: string | null;
  /** `table`, `cards`, … */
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
  /** Set for a view of type `cards`. */
  cards: BaseCards | null;
  /** Parts of the file that are not supported yet and therefore not applied. */
  unsupported: string[];
}

/** Typed wrappers around the Rust commands in src-tauri/src/lib.rs. */
export type RootKind = "obsidian" | "wiki" | "folder";

export interface WorkspaceRoot {
  /** Resolved path on this device. */
  path: string;
  /** The path as written when it starts with `$` (`$Documents/Books`); saved instead of `path`. */
  template?: string;
  name: string;
  kind: RootKind;
}

export interface Workspace {
  name: string;
  roots: WorkspaceRoot[];
}

/** The location variables of this device that the user defined (#495). */
export interface OwnLocations {
  /** Variable name to absolute folder. */
  variables: Record<string, string>;
  /** The OneDrive folder picked among several accounts. */
  onedrive?: string;
}

export interface ResolvedLink {
  root: string;
  path: string;
}

/** A declared input of an agent script. */
export interface ScriptInput {
  name: string;
  description: string | null;
  default: string | null;
  required: boolean;
}

export type ScriptTarget = "show" | "file" | "append" | "replace";

/** One validation problem of an invalid script. */
export interface ScriptIssue {
  /** The frontmatter key (`output.path`), or `frontmatter`, `body` or `file`. */
  key: string;
  reason: string;
}

/** One script of `.agents/scripts/` in the open vault (#297, ADR 0011). */
export interface ScriptInfo {
  /** Vault-relative: `.agents/scripts/<name>.md`. */
  file: string;
  name: string;
  description: string | null;
  harness: string | null;
  model: string | null;
  output: ScriptTarget | null;
  outputPath: string | null;
  tools: string[];
  inputs: ScriptInput[];
  triggers: unknown;
  prompt: string;
  /** The frontmatter as written. */
  frontmatter: string;
  /** The hash of the read the other fields come from. */
  sha256: string;
  valid: boolean;
  validation: string | null;
  /** The validation problems one by one; empty for a valid script. */
  issues: ScriptIssue[];
  runnable: boolean;
  /** Why the script cannot run. */
  reason: string | null;
  /** Why it cannot run whatever is granted; null when only grants (or nothing) are missing. */
  blocked: string | null;
  /** The tool entries that need a grant. */
  grantTools: string[];
  /** The prompt or the output path holds `{selection}`. */
  usesSelection: boolean;
  trust: "untrusted" | "trusted" | "changed";
  grants: string[];
  /** The folders or globs of the `watch` entries of `triggers` (#299). */
  watch: string[];
  /** The trigger entries Nixe does not run, each with why. */
  ignoredTriggers: string[];
  /** The trust of the current hash includes the trigger statement. */
  triggerTrusted: boolean;
  /** The folder trigger runs when files arrive. */
  triggerActive: boolean;
  /** Why a script with a `watch` entry does not trigger; null when it does or has none. */
  triggerReason: string | null;
}

/** The event of the folder triggers: every state of a file of a trigger. */
export const SCRIPT_TRIGGER_EVENT = "script-trigger";

export interface ScriptTriggerEvent {
  /** The vault-relative path of the script. */
  script: string;
  /** The vault-relative path of the file. */
  file: string;
  state: "queued" | "running" | "done" | "failed" | "offered";
  reason: string | null;
  /** The review branch of a finished run that changed notes. */
  branch: string | null;
}

/** A file that waits until the user chooses it. */
export interface OfferedFile {
  script: string;
  file: string;
  reason: string;
}

export type ScriptStatus = "ok" | "error" | "failed" | "timeout" | "cancelled" | "refused";

/** The end of a script run. */
export interface ScriptRunResult {
  status: ScriptStatus;
  reason: string | null;
  text: string;
  changedFiles: string[] | null;
  outputError: string | null;
  target: ScriptTarget | null;
}

/** What a run gets besides the script. */
export interface ScriptRunArgs {
  /** `{file}`, vault-relative. */
  fileArg: string | null;
  selection: string | null;
  inputs: Record<string, string>;
}

export const backend = {
  scriptsList: () => invoke<ScriptInfo[]>("scripts_list"),
  /** Trusts the script only while it still has the hash the dialog showed. */
  scriptTrust: (file: string, sha256: string, grants: string[], trigger: boolean) =>
    invoke<void>("script_trust", { file, sha256, grants, trigger }),
  /** Runs a trusted script in the vault root; resolves when the run ended. */
  scriptRun: (file: string, args: ScriptRunArgs) =>
    invoke<ScriptRunResult>("script_run", { file, ...args }),
  scriptStop: (file: string) => invoke<boolean>("script_stop", { file }),
  scriptTriggerOffered: () => invoke<OfferedFile[]>("script_trigger_offered"),
  scriptTriggerRunOffered: (script: string, file: string) =>
    invoke<void>("script_trigger_run_offered", { script, file }),
  takePendingFile: () => invoke<string | null>("take_pending_file"),
  readTextFile: (path: string) => invoke<string>("read_text_file", { path }),
  /**
   * The bytes of an `.epub` book (#486). The Rust side returns it only from the vault or from one
   * of `roots`, the roots of the open workspace, and refuses a book over its size limit.
   */
  readEpub: async (path: string, roots: string[]) =>
    new Uint8Array(await invoke<ArrayBuffer | number[]>("read_epub", { path, roots })),
  /**
   * The bytes of a `.pdf` document (#831). The Rust side returns it only from the vault or from
   * one of `roots`, the roots of the open workspace, and refuses a PDF over 200 MB.
   */
  readPdf: async (path: string, roots: string[]) =>
    new Uint8Array(await invoke<ArrayBuffer | number[]>("read_pdf", { path, roots })),
  /**
   * Downloads the EPUB book at an `https` URL into `books/` of the app data directory (outside
   * every vault) and returns its path; a book downloaded before is reused (#491).
   */
  downloadEpub: (url: string) => invoke<string>("download_epub", { url }),
  /** The saved reading position (JSON text) of a book in `.nixe/epub/` of the vault; null when there is none (#489). */
  readEpubPosition: (key: string) => invoke<string | null>("read_epub_position", { key }),
  /** Saves the reading position of a book in `.nixe/epub/` of the vault. */
  writeEpubPosition: (key: string, content: string) =>
    invoke<void>("write_epub_position", { key, content }),
  /** The saved reading position (JSON text) of a PDF in `.nixe/pdf/` of the vault; null when there is none (#838). */
  readPdfPosition: (key: string) => invoke<string | null>("read_pdf_position", { key }),
  /** Saves the reading position of a PDF in `.nixe/pdf/` of the vault. */
  writePdfPosition: (key: string, content: string) =>
    invoke<void>("write_pdf_position", { key, content }),
  /** Adds a highlight to `.nixe/highlights/` of the vault and returns it with its id (#822). */
  addHighlight: (highlight: NewHighlight) => invoke<Highlight>("highlight_add", { highlight }),
  /**
   * The highlights of a source (root name and path relative to it), oldest first; with `url` also
   * the highlights of a link note that was moved. Damaged files are skipped.
   */
  listHighlights: (root: string, path: string, url: string | null = null) =>
    invoke<Highlight[]>("highlight_list", { root, path, url }),
  /** The highlight `id`; null when there is none or its file is damaged. */
  getHighlight: (id: string) => invoke<Highlight | null>("highlight_get", { id }),
  /** Replaces the comment of a highlight and returns the highlight. */
  setHighlightComment: (id: string, comment: string) =>
    invoke<Highlight>("highlight_set_comment", { id, comment }),
  /** Deletes the file of a highlight. */
  removeHighlight: (id: string) => invoke<void>("highlight_remove", { id }),
  /** Atomic write; the Rust side only accepts the open note or a note inside the vault. */
  writeTextFile: (path: string, content: string) =>
    invoke<void>("write_text_file", { path, content }),
  /**
   * `writeTextFile` of an existing note that writes only while the file still holds `expected`:
   * a change made in between is not overwritten, the call rejects.
   */
  replaceTextFile: (path: string, expected: string, content: string) =>
    invoke<void>("replace_text_file", { path, expected, content }),
  /** Creates an empty file inside the vault; fails when it exists. */
  createFile: (path: string) => invoke<void>("create_file", { path }),
  /** Creates a folder and its missing parents inside the vault. */
  createDir: (path: string) => invoke<void>("create_dir", { path }),
  /** Moves a file or folder inside the vault, fails rather than replace, and rewrites the links to it in one batch. */
  renamePath: (from: string, to: string, author?: GitAuthor) =>
    invoke<RelinkChange[]>("rename_path", { from, to, ...author }),
  /** The last vault operation that is not undone yet; null without Git (#241). */
  lastVaultOperation: () => invoke<VaultOperation | null>("last_vault_operation"),
  /** Reverts the last vault operation as a new commit; rejects when it conflicts with later changes. */
  undoVaultOperation: (author?: GitAuthor) =>
    invoke<VaultOperation>("undo_vault_operation", { ...author }),
  /**
   * Puts the version of `from` at `revision` into the note `path` as one operation commit (#324);
   * the current state is committed first and `undoVaultOperation` brings it back.
   */
  gitRestoreNote: (path: string, from: string, revision: string, author?: GitAuthor) =>
    invoke<VaultOperation>("git_restore_note", { path, from, revision, ...author }),
  /**
   * Takes the changes of one note back (#319): the saved version returns, a new note is removed.
   * One vault operation, so `undoVaultOperation` brings the discarded state back.
   */
  gitDiscardNote: (path: string, author?: GitAuthor) =>
    invoke<VaultOperation>("git_discard_note", { path, ...author }),
  /** The notes an extraction into `target` would change; changes nothing. */
  extractPreview: (source: string, target: string, what: ExtractWhat, embed: boolean) =>
    invoke<ComposeChange[]>("extract_preview", { source, target, what, embed }),
  /** Moves the text into `target` (created when missing) and leaves a link or an embed. */
  extractText: (
    source: string,
    target: string,
    what: ExtractWhat,
    embed: boolean,
    author?: GitAuthor,
  ) => invoke<ComposeChange[]>("extract_text", { source, target, what, embed, ...author }),
  /** The notes a merge of `source` into `target` would change; changes nothing. */
  mergePreview: (source: string, target: string) =>
    invoke<ComposeChange[]>("merge_preview", { source, target }),
  /** Appends `source` to `target`, rewrites the links to it and moves it to `.trash/`. */
  mergeNote: (source: string, target: string, author?: GitAuthor) =>
    invoke<ComposeChange[]>("merge_note", { source, target, ...author }),
  /** Every replacement a find and replace would make, per note; changes nothing. */
  replacePreview: (options: ReplaceOptions) =>
    invoke<NoteReplacements[]>("replace_preview", { options }),
  /** Replaces in the vault as one batch; in a Git repository the open changes are committed first. */
  replaceApply: (
    options: ReplaceOptions,
    exclusions: ReplaceExclusions,
    name: string | null,
    email: string | null,
  ) => invoke<ReplaceApplied>("replace_apply", { options, exclusions, name, email }),
  /** The notes whose links a rename would rewrite; changes nothing. */
  relinkPreview: (from: string, to: string) =>
    invoke<RelinkChange[]>("relink_preview", { from, to }),
  /** Moves a file or folder to `.trash/` of the vault; returns the new path. */
  trashPath: (path: string, author?: GitAuthor) =>
    invoke<string>("trash_path", { path, ...author }),
  newNoteLocation: () => invoke<NewNoteLocation>("new_note_location"),
  /** The template folder of `.obsidian/templates.json` (vault-relative); null when it names none. */
  templateFolder: () => invoke<string | null>("template_folder"),
  /** The Daily notes settings of `.obsidian/daily-notes.json`. */
  dailyNotesConfig: () => invoke<DailyNotesConfig>("daily_notes_config"),
  /** False when reading the file would replace invalid UTF-8 bytes (editing would lose them). */
  /** Writes the captured text to the daily note or the inbox (#118); returns the note. */
  captureSave: (text: string) => invoke<string>("capture_save", { text }),
  /** Saves a URL as a link note (#507); `created` is false for a duplicate, `warning` names a failed fetch. */
  captureSaveLink: (url: string) =>
    invoke<{ path: string; created: boolean; warning: string | null }>("capture_save_link", {
      url,
    }),
  /**
   * Saves a URL as a link note below the vault-relative `folder` (#675); `created` is false for a
   * duplicate, `fetchError` says why the note holds the URL only.
   */
  clipLink: (root: string, link: NewLink) => invoke<LinkSaved>("clip_link", { root, ...link }),
  /** Note names of the vault for the `[[` completion of the capture window. */
  captureNoteNames: () => invoke<string[]>("capture_note_names"),
  /** The title of the page at a URL; null when it cannot be fetched within two seconds. */
  captureLinkTitle: (url: string) => invoke<string | null>("capture_link_title", { url }),
  captureHide: () => invoke<void>("capture_hide"),
  /** Registers the global shortcut of the settings file and creates or removes the window. */
  captureApply: () => invoke<void>("capture_apply"),
  /** The app settings file (`settings.json` in the app config directory); null before the first save. */
  readAppSettings: () => invoke<string | null>("read_app_settings"),
  writeAppSettings: (content: string) => invoke<void>("write_app_settings", { content }),
  /** The `.css` files of `themes` or `snippets` in the app config directory (#114). */
  readAppearance: (kind: "themes" | "snippets") => invoke<CssFile[]>("read_appearance", { kind }),
  /** The app config directory, which holds `themes/` and `snippets/`. */
  appearanceDir: () => invoke<string>("appearance_dir"),
  /** The fold state (`folds.json` in the app data directory, not in the vault); null before the first save. */
  readFolds: () => invoke<string | null>("read_folds"),
  writeFolds: (content: string) => invoke<void>("write_folds", { content }),
  /** `.nixe/bookmarks.json` of the vault, else `.obsidian/bookmarks.json`; null when it has neither. */
  readVaultBookmarks: () => invoke<string | null>("read_vault_bookmarks"),
  /** Replaces `.nixe/bookmarks.json` (`.nixe/` is created when missing). */
  writeVaultBookmarks: (content: string) => invoke<void>("write_vault_bookmarks", { content }),
  /** The bookmarks of all vaults in the app data directory; null before the first save. */
  readAppBookmarks: () => invoke<string | null>("read_app_bookmarks"),
  writeAppBookmarks: (content: string) => invoke<void>("write_app_bookmarks", { content }),
  /** Shows shortcuts in the native menu: accelerator per menu item id, null for none. */
  setMenuShortcuts: (shortcuts: Record<string, string | null>) =>
    invoke<number>("set_menu_shortcuts", { shortcuts }),
  /** The Obsidian settings of the open vault with the file each one comes from. */
  obsidianSettings: () => invoke<ObsidianSetting[]>("obsidian_settings"),
  /** `language`, `folders` and `files` of `.nixe/config.json` of the open vault. */
  vaultLayout: () => invoke<VaultLayout>("vault_layout"),
  /** Sets the folder role `role` on the vault-relative folder `path`; returns the new layout. */
  setFolderRole: (path: string, role: string, description: string | null, replace = false) =>
    invoke<VaultLayout>("set_folder_role", { path, role, description, replace }),
  /** Removes the role of the vault-relative folder `path`; returns the new layout. */
  removeFolderRole: (path: string) => invoke<VaultLayout>("remove_folder_role", { path }),
  /** Imports `.obsidian/` into `.nixe/` once, when the vault has no `.nixe/config.json`. */
  importObsidianSettings: () => invoke<ImportReport>("import_obsidian_settings"),
  linkFormat: () => invoke<LinkFormat["format"]>("link_format"),
  /** Saves pasted bytes into the attachment folder of `note`; returns the vault-relative path. */
  saveAttachment: (note: string, name: string, bytes: number[]) =>
    invoke<string>("save_attachment", { note, name, bytes }),
  /** Brings a dropped file into the vault (copied unless it is inside); returns the vault-relative path. */
  importAttachment: (note: string, source: string) =>
    invoke<string>("import_attachment", { note, source }),
  /** Every tag of the vault with the number of notes using it, most used first. */
  tags: () => invoke<TagCount[]>("tags"),
  /** The link notes with reader text under `## Archive`, relative to the vault. */
  linkReaderNotes: () => invoke<string[]>("link_reader_notes"),
  /**
   * The vault-relative path the link note `from` takes in `folder`: named after `title`, or as it
   * is without one. A name that a note or another archive file has gets a number.
   */
  linkTarget: (
    from: string,
    folder: string,
    title: string | null,
    url: string,
    archive: string[],
  ) => invoke<string>("link_target", { from, folder, title, url, archive }),
  /** Moves the archive files of a link note that moved; returns its `archive` list afterwards. */
  moveLinkArchive: (from: string, to: string, files: string[]) =>
    invoke<{ files: string[]; failed: string[] }>("move_link_archive", { from, to, files }),
  /** Moves the archive files of a deleted link note to the trash; returns why others stayed. */
  trashLinkArchive: (note: string, files: string[]) =>
    invoke<string[]>("trash_link_archive", { note, files }),
  /** `links.colors` of `.nixe/config.json`: the color name by collection path. */
  linkColors: () => invoke<Record<string, string>>("link_colors"),
  /** Stores the color of a collection (null: the default color); returns the colors afterwards. */
  setLinkColor: (collection: string, color: string | null) =>
    invoke<Record<string, string>>("set_link_color", { collection, color }),
  /** Whether a collection is empty, and the names its parent folder has already. */
  collectionContents: (collection: string) =>
    invoke<CollectionContents>("collection_contents", { collection }),
  /** Moves everything in a collection into its parent and removes the folder. */
  dissolveCollection: (collection: string, author?: GitAuthor) =>
    invoke<MovedEntry[]>("dissolve_collection", { collection, ...author }),
  /** Opens an archive file of a link note with the application of the system. */
  openLinkArchive: (root: string, note: string, file: string) =>
    invoke<void>("open_link_archive", { root, note, file }),
  isUtf8File: (path: string) => invoke<boolean>("is_utf8_file", { path }),
  isFile: (path: string) => invoke<boolean>("is_file", { path }),
  /** Whether anything is at `path`, also what the file tree hides. */
  pathExists: (path: string) => invoke<boolean>("path_exists", { path }),
  isDir: (path: string) => invoke<boolean>("is_dir", { path }),
  /** One folder level; without `filter` no file is left out by its name. */
  listDir: (path: string, filter?: { hidden: string[]; showAll: boolean }) =>
    invoke<DirEntry[]>("list_dir", { path, ...filter }),
  findWikiRoot: (path: string) => invoke<string>("find_wiki_root", { path }),
  findVaultRoot: (path: string) => invoke<string>("find_vault_root", { path }),
  /** The sub folders of `path`, relative to it, without the hidden ones; empty without the folder. */
  listFolders: (path: string) => invoke<string[]>("list_folders", { path }),
  listVaultFiles: (root: string) => invoke<string[]>("list_vault_files", { root }),
  /** The folders stored in `.nixe/workspace.json` of the open vault; null when it stores none. */
  readVaultWorkspace: () => invoke<Workspace | null>("read_vault_workspace"),
  writeVaultWorkspace: (workspace: Workspace) =>
    invoke<void>("write_vault_workspace", { workspace }),
  /** The names of the saved workspaces (app data directory, never the folders). */
  workspaceList: () => invoke<string[]>("workspace_list"),
  workspaceLoad: (name: string) => invoke<Workspace>("workspace_load", { name }),
  workspaceSave: (workspace: Workspace) => invoke<void>("workspace_save", { workspace }),
  workspaceDelete: (name: string) => invoke<void>("workspace_delete", { name }),
  /** `workspace` with the folder added as a root; the backend detects its kind. */
  workspaceAddRoot: (workspace: Workspace, path: string) =>
    invoke<Workspace>("workspace_add_root", { workspace, path }),
  /** The variable forms for the folder at `path`, deepest first; empty for a folder elsewhere. */
  workspaceVariableChoices: (path: string) =>
    invoke<VariableChoice[]>("workspace_variable_choices", { path }),
  /** `workspace` with the root at `path` renamed; refused for a clash or an invalid link prefix. */
  workspaceRenameRoot: (workspace: Workspace, path: string, name: string) =>
    invoke<Workspace>("workspace_rename_root", { workspace, path, name }),
  /** The own location variables of this device (app data, never a workspace or the vault). */
  locationsList: () => invoke<OwnLocations>("locations_list"),
  /** Defines `name` as an existing absolute folder; `previous` is the name before a rename. */
  locationsSet: (name: string, path: string, previous: string | null) =>
    invoke<OwnLocations>("locations_set", { name, path, previous }),
  locationsRemove: (name: string) => invoke<OwnLocations>("locations_remove", { name }),
  /** Stores the OneDrive folder picked among several accounts; `null` forgets it. */
  locationsChooseOnedrive: (path: string | null) =>
    invoke<OwnLocations>("locations_choose_onedrive", { path }),
  /** Resolves link targets of a note in root `from`; `Root name:Note` reaches another root. */
  workspaceResolveLinks: (workspace: Workspace, from: string, targets: string[]) =>
    invoke<(ResolvedLink | null)[]>("workspace_resolve_links", { workspace, from, targets }),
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
  /** Git state of the vault; null when the vault is not a Git repository. */
  gitVaultStatus: () => invoke<GitStatus | null>("git_vault_status"),
  /** The standard `.gitignore` entries the vault lacks (empty once dismissed); null without Git. */
  gitGitignoreMissing: () => invoke<string[] | null>("git_gitignore_missing"),
  /** Appends the missing entries under `# Nixe`; resolves with the lines it added. */
  gitGitignoreAdd: () => invoke<string[]>("git_gitignore_add"),
  /** Hides the `.gitignore` hint for this vault (kept in `.nixe/local/`). */
  gitGitignoreDismiss: () => invoke<void>("git_gitignore_dismiss"),
  /** Commits that touched a vault-relative note, newest first, following renames; `offset`/`limit` page. */
  gitNoteHistory: (path: string, offset: number, limit: number) =>
    invoke<HistoryEntry[]>("git_note_history", { path, offset, limit }),
  /** A note at a commit (empty when it did not exist there), or the file on disk for `rev: null`. */
  gitNoteVersion: (path: string, rev: string | null) =>
    invoke<string>("git_note_version", { path, rev }),
  /** Notes deleted by the last `commits` commits and not present now, newest first. */
  /** The notes (added, modified, deleted) that differ between the commit `from` and `to` (default HEAD). */
  gitChangesBetween: (from: string, to: string | null = null) =>
    invoke<GitChange[]>("git_changes_between", { from, to }),
  /** The newest commit at or before `time` (seconds since the epoch); null when the history starts later. */
  gitRevAt: (time: number) => invoke<string | null>("git_rev_at", { time }),
  /** The path of `nixe.log` (#412). */
  logPath: () => invoke<string>("log_path"),
  /** The text of `nixe.log`, newest lines last; `lines` keeps only the last ones. */
  logRead: (lines?: number) => invoke<string>("log_read", { lines: lines ?? null }),
  /** Puts a log level in effect without a restart; resolves to the level in effect. */
  logSetLevel: (level: string) => invoke<string>("log_set_level", { level }),
  /** The commits of the vault, newest first; `offset`/`limit` page. */
  gitVaultLog: (offset: number, limit: number) =>
    invoke<VaultCommit[]>("git_vault_log", { offset, limit }),
  /** Branches named with `prefix` that are ahead of the working branch, newest first. */
  gitReviewBranches: (prefix: string) => invoke<ReviewBranch[]>("git_review_branches", { prefix }),
  /** The notes the branch tip `rev` changed against the merge base with HEAD. */
  gitReviewChanges: (rev: string) => invoke<ReviewChanges>("git_review_changes", { rev }),
  /** The hunks of one note of the branch tip against the merge base. */
  gitReviewHunks: (tip: string, path: string) =>
    invoke<ReviewHunk[]>("git_review_hunks", { tip, path }),
  /**
   * Commits the accepted changes onto the working branch and, with `deleteBranch`, deletes the
   * branch locally and on the remote. Conflicts come back in the outcome; nothing is changed then.
   */
  gitReviewFinish: (
    branch: string,
    tip: string,
    decisions: NoteDecision[],
    deleteBranch: boolean,
    name: string | null,
    email: string | null,
  ) =>
    invoke<ReviewOutcome>("git_review_finish", {
      branch,
      tip,
      decisions,
      deleteBranch,
      name,
      email,
    }),
  /** The saved, unfinished decisions of a branch (text); null when there are none. */
  gitReviewStateLoad: (branch: string) =>
    invoke<string | null>("git_review_state_load", { branch }),
  /** Saves the decisions of a branch; null removes them. */
  gitReviewStateSave: (branch: string, content: string | null) =>
    invoke<void>("git_review_state_save", { branch, content }),
  gitDeletedNotes: (commits: number) => invoke<DeletedNote[]>("git_deleted_notes", { commits }),
  /** Notes the last `commits` commits added or changed and that exist now, newest first, at most `limit`. */
  gitRecentNotes: (commits: number, limit: number) =>
    invoke<RecentNote[]>("git_recent_notes", { commits, limit }),
  /**
   * Stages everything and commits; returns the commit id. An empty `message` gives
   * `vault backup: <timestamp>`; `name` and `email` are used when the Git config has no author.
   */
  gitVaultCommit: (
    message: string | null,
    name: string | null,
    email: string | null,
    paths: string[] | null = null,
  ) => invoke<string>("git_vault_commit", { message, name, email, paths }),
  /**
   * Sync: commits open changes, fetches, rebases the local commits onto the remote branch and
   * pushes. A conflict never stops it: the remote text stays in the note and the local text goes
   * to `Note (conflict <date> <device>).md` (see `SyncReport.conflicts`). A missing or rejected token
   * rejects with `auth-required:<host>` / `auth-failed:<host>`.
   */
  gitVaultSync: (name: string | null, email: string | null) =>
    invoke<SyncReport>("git_vault_sync", { name, email }),
  /** The conflict pair a note belongs to (as the original or the copy); null for other notes. */
  conflictPair: (path: string) => invoke<ConflictPair | null>("conflict_pair", { path }),
  /**
   * Keeps the text of this note (`this`) or of the other half of the pair (`other`): the original
   * gets that text and the copy moves to `.trash/`. Returns the path of the original.
   */
  resolveConflict: (path: string, keep: "this" | "other") =>
    invoke<string>("resolve_conflict", { path, keep }),
  /** Whether an access token is stored in the OS keychain for the remote host. The token is never returned. */
  gitTokenStatus: (host: string) => invoke<boolean>("git_token_status", { host }),
  /** Stores or replaces the token of a remote host in the OS keychain. */
  gitTokenSet: (host: string, token: string) => invoke<void>("git_token_set", { host, token }),
  gitTokenDelete: (host: string) => invoke<void>("git_token_delete", { host }),
  /** Tells the backend which hosts besides github.com may receive a token (GitHub Enterprise Server). */
  gitSetHosts: (hosts: string[]) => invoke<void>("git_set_hosts", { hosts }),
  /** Whether the GitHub CLI (`gh`) is installed. */
  gitProviderAvailable: () => invoke<boolean>("git_provider_available"),
  /**
   * Signs in through `gh` and stores the token in the keychain; the token never reaches the
   * webview. A web login shows its one-time code as `GIT_PROVIDER_CODE_EVENT`. Rejects with
   * `cancelled` or a plain message.
   */
  gitProviderLogin: (host: string) =>
    invoke<"taken-over" | "logged-in">("git_provider_login", { host }),
  /** Gives up the running web login. */
  gitProviderCancel: () => invoke<void>("git_provider_cancel"),
  /**
   * Clones a GitHub HTTPS url into `<parent>/<repository name>` and returns that folder. Progress comes
   * as `CLONE_PROGRESS_EVENT`. A failed or cancelled clone removes the folder it created. A missing or
   * rejected token rejects with `auth-required:<host>` / `auth-failed:<host>`, a cancel with `cancelled`.
   */
  gitCloneVault: (url: string, parent: string) =>
    invoke<string>("git_clone_vault", { url, parent }),
  /** Stops the running clone. */
  gitCloneCancel: () => invoke<void>("git_clone_cancel"),
  watchFile: (path: string) => invoke<void>("watch_file", { path }),
  /** Watches the further roots of the workspace; `ROOTS_CHANGED_EVENT` follows a change. */
  watchRoots: (paths: string[]) => invoke<void>("watch_roots", { paths }),
  /** Writes an exported file to the place the user (or `--out`) chose; any path, replaces a file. */
  writeExportFile: (path: string, content: string) =>
    invoke<void>("write_export_file", { path, content }),
  /** Prints the document of the headless export window into a PDF file (no dialog). */
  printExportPdf: (path: string, pageSize: string) =>
    invoke<void>("print_export_pdf", { path, pageSize }),
  /** Writes `folder` of a vault as a static website into `out`; the number of pages. */
  exportSite: (folder: string, out: string, exclude: string[] = []) =>
    invoke<number>("export_site", { folder, out, exclude }),
  /** The file as a `data:` URI; null when it cannot be read. */
  readDataUri: (path: string) => invoke<string | null>("read_data_uri", { path }),
  /** A file of the frontend bundle (a KaTeX font) as a `data:` URI; null when the bundle has none. */
  readBundledDataUri: (path: string) => invoke<string | null>("read_bundled_data_uri", { path }),
  /** The export `nixe export` asked for, once. */
  takePendingExport: () => invoke<ExportRequest | null>("take_pending_export"),
  /** One note of a folder export: progress on stderr, the written PDF on stdout. */
  reportExportNote: (report: ExportNoteReport) => invoke<void>("report_export_note", { ...report }),
  /** Ends a headless `nixe export`: the message goes to stdout (code 0) or stderr, then the process exits. */
  finishExport: (code: number, message: string) => invoke<void>("finish_export", { code, message }),
};

/** `nixe export <note> --format html|pdf` (cli.rs `ExportRequest`). */
export interface ExportRequest {
  /** Absolute path of the note; of the folder for a folder export. */
  note: string;
  /** Absolute vault root of the note. */
  vaultRoot: string;
  format: "html" | "pdf";
  /** Absolute path of the file; of the target directory for a folder export. */
  out: string | null;
  dark: boolean | null;
  pageSize: string | null;
  /** No window: the command waits for the file and the process ends with `finishExport`. */
  headless: boolean;
  /** The notes of a folder export; null or absent for one note. */
  notes?: FolderNote[] | null;
}

/** One note of a folder export and the PDF it becomes (cli_export.rs `FolderNote`). */
export interface FolderNote {
  note: string;
  /** Path relative to the exported folder. */
  name: string;
  out: string;
}

export interface ExportNoteReport {
  /** From 1. */
  index: number;
  total: number;
  name: string;
  /** The written PDF; null when the note failed. */
  written: string | null;
  error: string | null;
}

/** The source kinds a highlight marks (`highlights.rs`, docs/highlights.md). */
export type HighlightKind = "epub" | "link" | "pdf";
/**
 * A highlight to add: the source, the anchor of its kind (`cfi` for `epub`; `url`, `prefix`,
 * `suffix` for `link`; `page`, `prefix`, `suffix` for `pdf`), the quote and the comment.
 */
export interface NewHighlight {
  kind: HighlightKind;
  /** The root name of the source. */
  root: string;
  /** The path of the source relative to its root. */
  path: string;
  cfi?: string | null;
  url?: string | null;
  /** 1-based. */
  page?: number | null;
  prefix?: string | null;
  suffix?: string | null;
  quote: string;
  comment?: string;
}
/** A stored highlight; `id` is `<UTC YYYYMMDDTHHMMSSZ>-<6 hex>`, `created` ISO 8601 with offset. */
export interface Highlight {
  id: string;
  kind: HighlightKind;
  root: string;
  path: string;
  created: string;
  cfi: string | null;
  url: string | null;
  page: number | null;
  prefix: string | null;
  suffix: string | null;
  quote: string;
  comment: string;
}

export const OPEN_FILE_EVENT = "open-file-requested";
/** A `nixe export` reached the running window; `takePendingExport` holds it. */
export const EXPORT_EVENT = "export-requested";
/** Piped content (`nixe -`) lives in this private cache file, see `src-tauri/src/piped.rs`. */
export const STDIN_FILE_SUFFIX = "/nixe-stdin/stdin.md";
/** Emitted with an `IndexStatus` while the vault index is built. */
export const INDEX_EVENT = "index-status";
export const FILE_CHANGED_EVENT = "file-changed";
/** A file or folder appeared, went or moved in a further root of the workspace. */
export const ROOTS_CHANGED_EVENT = "roots-changed";
/** A link to save with `clip_link`. */
export interface NewLink {
  url: string;
  tags: string[];
  folder: string;
  /** Null takes the description of the page. */
  description: string | null;
}
export interface LinkSaved {
  /** The note (absolute path). */
  path: string;
  created: boolean;
  warning: string | null;
  fetchError: string | null;
}
/** Emitted with a `VaultChange[]` after the index applied a batch of vault file changes. */
export const VAULT_CHANGED_EVENT = "vault-changed";
export type VaultChangeKind = "create" | "modify" | "remove" | "rename";
export interface VaultChange {
  path: string;
  kind: VaultChangeKind;
  /** Old path of a rename. */
  from?: string;
}
export const MENU_EVENT = "menu";
/** Emitted with the one-time code (a string) while `gh` waits for the browser login. */
export const GIT_PROVIDER_CODE_EVENT = "git-provider-code";
/** Emitted with a `CloneProgress` while a vault is cloned. */
export const CLONE_PROGRESS_EVENT = "git-clone-progress";
export interface CloneProgress {
  received: number;
  total: number;
}
/** Error text of a clone the user cancelled. */
export const CLONE_CANCELLED = "cancelled";
