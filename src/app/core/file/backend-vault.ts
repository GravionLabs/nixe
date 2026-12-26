/** The vault, its notes, folders, workspaces and the note-level actions on them. The calls are wrapped by `backend.ts`. */

import type { ConfigFault } from "../workspace/vault-config-schema";
import { loggedInvoke as invoke } from "../log/logged-invoke";
import type { GitAuthor, Done } from "./backend-git";
import type { IndexedLink } from "./backend-index";
import type { DirEntry, TreeFilter } from "./tree-listing";

export type { DirEntry, TreeFilter } from "./tree-listing";

/** Where a format stands in the archive queue (`link-archive-changed`, `link_archive_states`). */
export type FormatState =
  | { state: "queued" }
  | { state: "done" }
  | { state: "unavailable"; reason: string };

/** The formats of one note by name (`html`, `screenshot`, `pdf`). */
export type NoteFormats = Readonly<Record<string, FormatState>>;

/** The payload of the event `link-archive-changed`. */
export interface LinkArchiveChanged {
  root: string;
  note: string;
  formats: NoteFormats;
}

export const LINK_ARCHIVE_EVENT = "link-archive-changed";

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

export interface NoteSummary {
  /** Vault-relative path. */
  path: string;
  title: string;
  aliases: string[];
}

/** Where a new note goes, from `.nixe/config.json` (`newNotes`). */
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

/** How a link to a note is written (`newNotes.linkFormat` of `.nixe/config.json`). */
export interface LinkFormat {
  format: "shortest" | "relative" | "absolute";
}

/** The `daily` section of `.nixe/config.json`; a key it does not set is null. */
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

/** What the editor of `.nixe/config.json` opens with. */
export interface VaultConfigText {
  text: string;
  /** The file exists; the first save creates it otherwise. */
  exists: boolean;
}

/** `language`, `folders` and `files` of `.nixe/config.json`; empty without the file. */
/** A vault profile as the list shows it (`vault_profiles`). */
export interface ProfileInfo {
  id: string;
  version: number;
  /** Name and description by language; `en` is always there. */
  name: Record<string, string>;
  description: Record<string, string>;
  languages: string[];
  skills: string[];
  /** `own`: a folder of `<app data>/profiles/` (#1241); `fetched`: of a Git repository (#1246). */
  source: "builtin" | "own" | "fetched";
  /** `<host>/<owner>/<repository>` of a fetched profile. */
  repository?: string;
  /** The skills a fetched profile names that are not of Nixe; not in `skills`. */
  droppedSkills?: string[];
}

/** A profile of a repository that is refused; `folder` is empty for the repository itself. */
export interface RepositoryFault {
  folder: string;
  reason: string;
}

/** A confirmed Git repository with profiles (`vault_profile_repositories`, #1246). */
export interface ProfileRepository {
  /** `<host>/<owner>/<repository>` */
  id: string;
  url: string;
  commit: string;
  faults: RepositoryFault[];
}

/** A text of a fetched profile to confirm; `source` of a changed one has `+`, `-` or a space per line. */
export interface ReviewedText {
  path: string;
  rules: boolean;
  change: "added" | "changed" | "removed";
  source: string;
}

export interface ReviewedProfile {
  id: string;
  name: Record<string, string>;
  change: "added" | "changed" | "removed" | "unchanged";
  newPaths: string[];
  newSkills: string[];
  droppedSkills: string[];
  texts: ReviewedText[];
}

/** A fetched commit of a repository against the confirmed one; null: the repository is new. */
export interface RepositoryReview {
  id: string;
  commit: string;
  confirmed: string | null;
  profiles: ReviewedProfile[];
  faults: RepositoryFault[];
}

/** The folder of the own profiles and those that are left out (`vault_own_profiles`, #1242). */
export interface OwnProfiles {
  /** Null when the system has no app data folder. */
  folder: string | null;
  /** `id` is the name of the folder; null: the folder of the own profiles cannot be read. */
  faults: { id: string | null; reason: string }[];
}

/** What the open vault saved as a profile would hold (`vault_profile_contents`, #1244). */
export interface VaultProfileContents {
  language: string;
  roles: { role: string; path: string; description: string | null }[];
  /** The file roles; each file is created empty. */
  files: { role: string; path: string }[];
  templateFolder: string | null;
  /** Relative to `templateFolder`. */
  templates: string[];
  /** The text below the heading of the vault's rules. */
  rules: string | null;
}

/** One path of the report of an apply: a folder has a trailing `/`. */
export interface ProfileChange {
  path: string;
  status: "created" | "kept" | "updated";
}

/** The report of applying one profile (`vault_apply_profile`). */
export interface ProfileReport {
  profile: string;
  version: number;
  language: string;
  paths: ProfileChange[];
  /** The welcome note of the profile (vault-relative), when it has one. */
  welcome?: string;
  /** The repository of a fetched profile and its rules for agents, to read before the apply. */
  repository?: string;
  rules?: string;
  notices: string[];
}

/** What the welcome note of a new vault says about the skills (#1100). */
export type SkillsNote = "installing" | "later" | "computer";

export interface VaultLayout {
  language: string | null;
  folders: Record<string, LayoutEntry>;
  files: Record<string, LayoutEntry>;
  /** `inbox.convert` (#949): photos and scans written into the inbox are shrunk. */
  inboxConvert: boolean;
}

/** What a paste or drop wrote: the vault-relative paths, and why a conversion failed (the original was written then). */
export interface Attached {
  paths: string[];
  warning: string | null;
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

/** An archive file of a deleted link in `.trash/.archive/`. */
export interface TrashedArchiveFile {
  /** The entry of the `archive` list of the note. */
  file: string;
  /** Its name in the trash; a taken name got a number. */
  name: string;
}

/** One note of a batch move (#1028): into `folder` under its own name, or with `to` exactly there. */
export interface LinkMoveRequest {
  /** The note, relative to the vault. */
  from: string;
  folder?: string;
  to?: string;
  /** Its `archive` list. */
  archive: string[];
}

/** A note of a batch that stayed where it was, and why. */
export interface FailedLink {
  path: string;
  reason: string;
}

/** What a batch move did: the notes that moved (paths relative to the vault) and those that did not. */
export interface LinkMoves {
  moved: { from: string; to: string; archive: string[] }[];
  failed: FailedLink[];
  /** The notes whose links were rewritten. */
  relinked: string[];
  /** What went wrong after a note had moved: archive files that stayed, links not rewritten. */
  warnings: string[];
}

/** A link note in the trash: where it was, where it is and its archive files. */
export interface TrashedLink {
  path: string;
  trashed: string;
  files: TrashedArchiveFile[];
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

export const FILE_CHANGED_EVENT = "file-changed";

/** A file or folder appeared, went or moved in a further root of the workspace. */
export const ROOTS_CHANGED_EVENT = "roots-changed";

/** Emitted with a `VaultChange[]` after the index applied a batch of vault file changes. */
export const VAULT_CHANGED_EVENT = "vault-changed";
/**
 * Emitted with the `VaultChange[]` a scan found after events of the watcher were lost or could not be
 * applied. The list may be incomplete: the tree and the open tabs are read again.
 */
export const VAULT_RESCANNED_EVENT = "vault-rescanned";

export type VaultChangeKind = "create" | "modify" | "remove" | "rename";

export interface VaultChange {
  path: string;
  kind: VaultChangeKind;
  /** Old path of a rename. */
  from?: string;
}

export const vaultBackend = {
  readTextFile: (path: string) => invoke<string>("read_text_file", { path }),
  /** `readTextFile` of a file of the open vault; any other path is refused, links resolved. */
  readVaultFile: (path: string) => invoke<string>("read_vault_file", { path }),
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
    invoke<Done<RelinkChange[]>>("rename_path", { from, to, ...author }),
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
  ) => invoke<Done<ComposeChange[]>>("extract_text", { source, target, what, embed, ...author }),
  /** The notes a merge of `source` into `target` would change; changes nothing. */
  mergePreview: (source: string, target: string) =>
    invoke<ComposeChange[]>("merge_preview", { source, target }),
  /** Appends `source` to `target`, rewrites the links to it and moves it to `.trash/`. */
  mergeNote: (source: string, target: string, author?: GitAuthor) =>
    invoke<Done<ComposeChange[]>>("merge_note", { source, target, ...author }),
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
    invoke<Done<string>>("trash_path", { path, ...author }),
  newNoteLocation: () => invoke<NewNoteLocation>("new_note_location"),
  /** The template folder of `.nixe/config.json` (vault-relative); null when it names none. */
  templateFolder: () => invoke<string | null>("template_folder"),
  /** The Daily notes settings of `.nixe/config.json`. */
  dailyNotesConfig: () => invoke<DailyNotesConfig>("daily_notes_config"),
  /** The Obsidian settings of the open vault with the file each one comes from. */
  obsidianSettings: () => invoke<ObsidianSetting[]>("obsidian_settings"),
  /** `language`, `folders`, `files` and `inbox.convert` of `.nixe/config.json` of the open vault. */
  vaultLayout: () => invoke<VaultLayout>("vault_layout"),
  /**
   * The faults of `.nixe/config.json` that its JSON Schema cannot carry (#1090), each with its JSON
   * path; `text` is the content of an editor, without it the file of the vault is read.
   */
  validateVaultConfig: (text?: string) =>
    invoke<ConfigFault[]>("validate_vault_config", { text: text ?? null }),
  /** `.nixe/config.json` for the editor (#1091); without the file the configuration in effect. */
  readVaultConfig: () => invoke<VaultConfigText>("read_vault_config"),
  /**
   * Writes `.nixe/config.json` from `text` after the core validated it (#1091). `expected` is the
   * file as it was read (null: there was none); rejects with `changed-on-disk` when it differs now.
   */
  writeVaultConfig: (text: string, expected: string | null) =>
    invoke<VaultLayout>("write_vault_config", { text, expected }),
  /** The confirmed Git repositories with profiles (#1246). */
  vaultProfileRepositories: () => invoke<ProfileRepository[]>("vault_profile_repositories"),
  /** Fetches a repository to be confirmed; nothing of it is offered yet (#1246). */
  vaultProfileRepositoryAdd: (url: string) =>
    invoke<RepositoryReview>("vault_profile_repository_add", { url }),
  /** Fetches a repository again; the confirmed commit stays in use (#1246). */
  vaultProfileRepositoryUpdate: (id: string) =>
    invoke<RepositoryReview>("vault_profile_repository_update", { id }),
  /** Puts the shown commit into use (#1246). */
  vaultProfileRepositoryConfirm: (id: string, commit: string) =>
    invoke<void>("vault_profile_repository_confirm", { id, commit }),
  /** Drops a repository that was fetched and not confirmed (#1246). */
  vaultProfileRepositoryDiscard: (id: string) =>
    invoke<void>("vault_profile_repository_discard", { id }),
  /** Removes a repository with its profiles; no vault changes (#1246). */
  vaultProfileRepositoryRemove: (id: string) =>
    invoke<void>("vault_profile_repository_remove", { id }),
  /** The vault profiles, built-in, own and fetched (#1099, #1241, #1246): texts per language, languages, skills. */
  vaultProfiles: () => invoke<ProfileInfo[]>("vault_profiles"),
  /** Where the own profiles lie and the faults of the ones `vaultProfiles` leaves out (#1242). */
  vaultOwnProfiles: () => invoke<OwnProfiles>("vault_own_profiles"),
  /** Copies the built-in profile `from` to the own profile `id` named `name` (#1242). */
  vaultProfileCopy: (from: string, id: string, name: string) =>
    invoke<void>("vault_profile_copy", { from, id, name }),
  /** What the open vault saved as a profile would hold; writes nothing (#1244). */
  vaultProfileContents: () => invoke<VaultProfileContents>("vault_profile_contents"),
  /**
   * Saves the open vault as the own profile `id` (#1244). `expected` is what was listed; rejects
   * with `changed-on-disk` when the vault holds something else now.
   */
  vaultProfileFromVault: (id: string, name: string, expected: VaultProfileContents) =>
    invoke<void>("vault_profile_from_vault", { id, name, expected }),
  /** The `profile.json` of the own profile `id` (#1243). */
  vaultProfileRead: (id: string) =>
    invoke<{ text: string; exists: boolean }>("vault_profile_read", { id }),
  /** The faults `text` would have as the manifest of the own profile `id`, as JSON paths (#1243). */
  vaultProfileValidate: (id: string, text: string) =>
    invoke<{ path: string; message: string }[]>("vault_profile_validate", { id, text }),
  /** Writes the manifest of `id`; rejects with `changed-on-disk` or the first fault (#1243). */
  vaultProfileWrite: (id: string, text: string, expected: string | null) =>
    invoke<void>("vault_profile_write", { id, text, expected }),
  /** Moves the folder of the own profile `id` to the trash of the system; desktop only (#1242). */
  vaultProfileDelete: (id: string) => invoke<void>("vault_profile_delete", { id }),
  /**
   * Sets the profiles `profiles` up in the folder `folder` in `language` (null: the vault's, else
   * English) and returns one report per profile. `dryRun` writes nothing (#1099). Rejects with the
   * refusal of the engine.
   */
  vaultApplyProfile: (
    folder: string,
    profiles: string[],
    language: string | null,
    dryRun: boolean,
  ) => invoke<ProfileReport[]>("vault_apply_profile", { folder, profiles, language, dryRun }),
  /**
   * "New vault" (#1088): applies `profiles` to a folder that does not exist or is empty; a refusal
   * removes what the run created. `dryRun` plans and writes nothing.
   */
  vaultCreateFromProfiles: (
    folder: string,
    profiles: string[],
    language: string | null,
    dryRun: boolean,
    skillsNote: SkillsNote = "installing",
  ) =>
    invoke<ProfileReport[]>("vault_create_from_profiles", {
      folder,
      profiles,
      language,
      dryRun,
      skillsNote,
    }),
  /**
   * Makes the folder of a new vault a Git repository: the `.gitignore` block and one commit of its
   * files; `remote` becomes `origin`. Rejects with the refusal of Git; the files stay (#1100).
   */
  vaultInitGit: (
    folder: string,
    remote: string | null,
    name: string | null,
    email: string | null,
  ) => invoke<string>("vault_init_git", { folder, remote, name, email }),
  /** Sets the folder role `role` on the vault-relative folder `path`; returns the new layout. */
  setFolderRole: (path: string, role: string, description: string | null, replace = false) =>
    invoke<VaultLayout>("set_folder_role", { path, role, description, replace }),
  /**
   * Renames the folder of `role` to the vault-relative `path` (roles below it and links follow);
   * `from` is the folder to rename when the config names `path` already. Rejects with
   * `target-exists: <path>` when `path` exists. Returns the new layout.
   */
  renameRoleFolder: (role: string, path: string, from?: string, author?: GitAuthor) =>
    invoke<VaultLayout>("rename_role_folder", { role, path, from: from ?? null, ...author }),
  /** Removes the role of the vault-relative folder `path`; returns the new layout. */
  removeFolderRole: (path: string) => invoke<VaultLayout>("remove_folder_role", { path }),
  /** Writes `inbox.convert` of `.nixe/config.json` (#949); returns the new layout. */
  setInboxConvert: (on: boolean) => invoke<VaultLayout>("set_inbox_convert", { on }),
  /** Imports `.obsidian/` into `.nixe/` once, when the vault has no `.nixe/config.json`. */
  importObsidianSettings: () => invoke<ImportReport>("import_obsidian_settings"),
  linkFormat: () => invoke<LinkFormat["format"]>("link_format"),
  /** Saves pasted bytes into the attachment folder of `note`, converted in the inbox (#949). */
  saveAttachment: (note: string, name: string, bytes: number[]) =>
    invoke<Attached>("save_attachment", { note, name, bytes }),
  /** Saves a picked photo into the inbox of the vault, converted while `inbox.convert` is on. */
  saveToInbox: (name: string, bytes: number[]) =>
    invoke<Attached>("save_to_inbox", { name, bytes }),
  /** Brings a dropped file into the vault (copied unless it is inside); returns the vault-relative path. */
  importAttachment: (note: string, source: string) =>
    invoke<Attached>("import_attachment", { note, source }),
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
  /** Moves the archive files of a deleted link note to the trash; returns what moved and why others stayed. */
  trashLinkArchive: (note: string, files: string[]) =>
    invoke<{ trashed: TrashedArchiveFile[]; failed: string[] }>("trash_link_archive", {
      note,
      files,
    }),
  /** Puts the archive files that `trashLinkArchive` moved back next to the restored note; returns why others stayed. */
  restoreLinkArchive: (note: string, files: TrashedArchiveFile[]) =>
    invoke<string[]>("restore_link_archive", { note, files }),
  /**
   * Moves several link notes with their archive files and rewrites the links to them (#1028); in a
   * Git vault one commit. A note that cannot be moved is named in `failed`, the others are done.
   */
  moveLinks: (moves: LinkMoveRequest[], author?: GitAuthor) =>
    invoke<LinkMoves>("move_links_batch", { moves, ...author }),
  /** Moves several link notes and their archive files to the trash; in a Git vault one commit. */
  trashLinks: (notes: { path: string; archive: string[] }[], author?: GitAuthor) =>
    invoke<{ trashed: TrashedLink[]; failed: FailedLink[]; warnings: string[] }>(
      "trash_links_batch",
      { notes, ...author },
    ),
  /** Puts the notes `trashLinks` moved back with their archive files; in a Git vault one commit. */
  restoreLinks: (notes: TrashedLink[], author?: GitAuthor) =>
    invoke<{ restored: string[]; failed: FailedLink[]; warnings: string[] }>(
      "restore_links_batch",
      { notes, ...author },
    ),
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
    invoke<Done<MovedEntry[]>>("dissolve_collection", { collection, ...author }),
  /**
   * Writes the link notes of the vault, or of one collection, as a bookmark file (Netscape HTML)
   * to `file`; the same code as `nixe export-links`.
   */
  exportLinks: (file: string, collection: string | null) =>
    invoke<{ links: number; skipped: number }>("export_links", { file, collection }),
  /**
   * Queues the archive copies of the link note `note` (below the vault) again, and its reader text
   * when it has none. Returns what was queued; empty when there is nothing to make.
   */
  archiveLinkAgain: (note: string) => invoke<string[]>("archive_link_again", { note }),
  /** Opens an archive file of a link note with the application of the system. */
  openLinkArchive: (root: string, note: string, file: string) =>
    invoke<void>("open_link_archive", { root, note, file }),
  /** The archive state of the formats per note (below the vault), kept by the archive queue. */
  linkArchiveStates: (root: string) =>
    invoke<Record<string, Record<string, FormatState>>>("link_archive_states", { root }),
  isUtf8File: (path: string) => invoke<boolean>("is_utf8_file", { path }),
  isFile: (path: string) => invoke<boolean>("is_file", { path }),
  /** Whether anything is at `path`, also what the file tree hides. */
  pathExists: (path: string) => invoke<boolean>("path_exists", { path }),
  isDir: (path: string) => invoke<boolean>("is_dir", { path }),
  /**
   * Opens a file with the app of the system. The core asks before anything that is no document and
   * refuses programs and scripts.
   */
  openFile: (path: string) => invoke<void>("open_file", { path }),
  /** Shows a file or folder in the file manager. */
  revealPath: (path: string) => invoke<void>("reveal_path", { path }),
  /**
   * Whether the core may open the folder at `path`. A folder the user never chose in a dialog asks
   * natively first; false for a missing or declined one.
   */
  requestFolderAccess: (path: string, ask: boolean) =>
    invoke<boolean>("request_folder_access", { path, ask }),
  /** Where a remembered vault is now, after iOS moved the app container; null when it is gone. */
  relocateVault: (path: string) => invoke<string | null>("relocate_vault", { path }),
  /** The vaults in the Documents folder of the app (iOS). */
  deviceVaults: () => invoke<string[]>("device_vaults"),
  /** One folder level; without `filter` no file is left out by its name. */
  listDir: (path: string, filter?: TreeFilter) =>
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
  watchFile: (path: string) => invoke<void>("watch_file", { path }),
  /** Watches the further roots of the workspace; `ROOTS_CHANGED_EVENT` follows a change. */
  watchRoots: (paths: string[]) => invoke<void>("watch_roots", { paths }),
};
