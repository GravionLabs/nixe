/** The scripts, the reader and export, highlights, the app settings, quick capture and the log. The calls are wrapped by `backend.ts`. */

import { loggedInvoke as invoke } from "../log/logged-invoke";
import type { ScriptReason } from "../scripts/script-reason";
import type { CssFile } from "../appearance/appearance-core";
import type { Period } from "../daily/period-core";
import type { Attached, DailyNotesConfig } from "./backend-vault";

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
  validation: ScriptReason | null;
  /** The validation problems one by one; empty for a valid script. */
  issues: ScriptIssue[];
  runnable: boolean;
  /** Why the script cannot run. */
  reason: ScriptReason | null;
  /** Why it cannot run whatever is granted; null when only grants (or nothing) are missing. */
  blocked: ScriptReason | null;
  /** The tool entries that need a grant. */
  grantTools: string[];
  /** The prompt or the output path holds `{selection}`. */
  usesSelection: boolean;
  trust: "untrusted" | "trusted" | "changed";
  grants: string[];
  /** The folders or globs of the `watch` entries of `triggers` (#299). */
  watch: string[];
  /** The trigger entries Nixe does not run, each with why. */
  ignoredTriggers: ScriptReason[];
  /** The trust of the current hash includes the trigger statement. */
  triggerTrusted: boolean;
  /** The folder trigger runs when files arrive. */
  triggerActive: boolean;
  /** Why a script with a `watch` entry does not trigger; null when it does or has none. */
  triggerReason: ScriptReason | null;
}

/** The event of the folder triggers: every state of a file of a trigger. */
export const SCRIPT_TRIGGER_EVENT = "script-trigger";

export interface ScriptTriggerEvent {
  /** The vault-relative path of the script. */
  script: string;
  /** The vault-relative path of the file. */
  file: string;
  state: "queued" | "running" | "done" | "failed" | "offered";
  reason: ScriptReason | null;
  /** The review branch of a finished run that changed notes. */
  branch: string | null;
}

/** A file that waits until the user chooses it. */
export interface OfferedFile {
  script: string;
  file: string;
  reason: ScriptReason;
}

export type ScriptStatus = "ok" | "error" | "failed" | "timeout" | "cancelled" | "refused";

/** The notes of one release, Markdown. */
export interface ReleaseNote {
  version: string;
  notes: string;
}

/** A release newer than the running app, with the link to its APK (`commands/release.rs`). */
export interface AndroidRelease {
  version: string;
  url: string;
}

/** The end of a script run. */
export interface ScriptRunResult {
  status: ScriptStatus;
  reason: ScriptReason | null;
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

/** Shared entries wait for a vault (payload: how many), see `docs/links.md`. */
export const SHARE_PENDING_EVENT = "share-queue-pending";

/** Shared entries were saved into the vault (payload: how many). */
export const SHARE_SAVED_EVENT = "share-queue-saved";

/** A `nixe export` reached the running window; `takePendingExport` holds it. */
export const EXPORT_EVENT = "export-requested";

/** Piped content (`nixe -`) lives in this private cache file, see `src-tauri/src/piped.rs`. */
export const STDIN_FILE_SUFFIX = "/nixe-stdin/stdin.md";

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
  /** The copies of `links.archive` are made in the background (`links::queue`). */
  archiving: boolean;
}

/** One skill of the open vault (#1120): `.agents/skills/*` and `.claude/skills/*`. */
export interface SkillInfo {
  name: string;
  description: string | null;
  argumentHint: string | null;
  /** The `source` of `skills-lock.json`; null for a local skill. */
  source: string | null;
  /** Vault-relative path of `SKILL.md`. */
  file: string;
  /** Vault-relative path of `EXAMPLES.md`. */
  examples: string | null;
  /** Why the frontmatter cannot be used. */
  error: string | null;
}

/** One agent that can run a skill (#1122), from the table of the core; `available` is its program on the PATH. */
export interface SkillAgentInfo {
  id: string;
  label: string;
  program: string;
  installHint: string;
  /** `/` or `$`: what a prompt puts before the name of a skill. */
  skillPrefix: string;
  available: boolean;
}

/** One folder of `.nixe/plugins/` (#910); `manifest` is the text of its `manifest.json`. */
export interface PluginFolder {
  id: string;
  manifest: string | null;
  /** Why the manifest was not read; `code`: `main.js` is missing or it or `styles.css` cannot be read. */
  fault: "missing" | "link" | "unreadable" | "code" | null;
  /** The SHA-256 of `manifest.json`, `main.js` and `styles.css`; null with a fault (#1617). */
  sha256: string | null;
  /** Enabled on this machine for the files as they are now. */
  enabled: boolean;
  /** Enabled on this machine, but the files changed since: not enabled until confirmed again. */
  changed: boolean;
}

/** The plugin folders of the vault `vault`, the key the other plugin commands want back. */
export interface PluginList {
  vault: string;
  plugins: PluginFolder[];
}

export const MENU_EVENT = "menu";

export const appBackend = {
  scriptsList: () => invoke<ScriptInfo[]>("scripts_list"),
  skillsList: () => invoke<SkillInfo[]>("skills_list"),
  pluginsList: () => invoke<PluginList>("plugins_list"),
  /**
   * Copies the plugin of `folder`, chosen in a dialog, into `vault` (desktop); it is off. Rejects,
   * with the reason, when the core refuses the folder or the plugin.
   */
  pluginAdd: (vault: string, folder: string) => invoke<void>("plugin_add", { vault, folder }),
  /**
   * Moves the plugin `id` of `vault` to the trash of the vault and takes the consent to run it back
   * (desktop). Rejects when `vault` is not the open one, `id` is not listed or the move fails.
   */
  pluginRemove: (vault: string, id: string) => invoke<void>("plugin_remove", { vault, id }),
  /**
   * Enables a plugin on this machine for the files with `sha256` (the hash of the list the user
   * answered for); rejects when `vault` is no longer the open one or the files changed meanwhile.
   */
  pluginSetEnabled: (vault: string, id: string, enabled: boolean, sha256: string | null) =>
    invoke<void>("plugin_set_enabled", { vault, id, enabled, sha256 }),
  /**
   * The text of `.nixe/plugins/<id>/data.json`; null when the plugin has no data yet. Rejects when
   * `vault` is not the open one.
   */
  pluginDataLoad: (vault: string, id: string) =>
    invoke<string | null>("plugin_data_load", { vault, id }),
  /** Replaces `data.json` of the plugin; `text` must be JSON. Rejects like `pluginDataLoad`. */
  pluginDataSave: (vault: string, id: string, text: string) =>
    invoke<void>("plugin_data_save", { vault, id, text }),
  skillAgents: () => invoke<SkillAgentInfo[]>("skill_agents"),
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
  /** Android: the latest release when it is newer than the app, else null. Reaches GitHub. */
  androidReleaseCheck: () => invoke<AndroidRelease | null>("android_release_check"),
  /**
   * The notes of the recent releases newer than `since` (all without one), newest first. Reaches
   * GitHub.
   */
  releaseNotes: (since: string | null) => invoke<ReleaseNote[]>("release_notes", { since }),
  takePendingFile: () => invoke<string | null>("take_pending_file"),
  /** How many shared entries wait to be saved into a vault; 0 without a share queue. */
  shareQueuePending: () => invoke<number>("share_queue_pending"),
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
  /** False when reading the file would replace invalid UTF-8 bytes (editing would lose them). */
  /** The `weekly` or `monthly` settings of `.nixe/config.json`; the format is always set (#2111). */
  periodicNotesConfig: (period: Period) =>
    invoke<DailyNotesConfig>("periodic_notes_config", { period }),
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
  /** Android: the icons of the status and navigation bar and the background behind them (#1533). */
  setSystemBarStyle: (dark: boolean) => invoke<void>("plugin:system-bars|setStyle", { dark }),
  /** The fold state (`folds.json` in the app data directory, not in the vault); null before the first save. */
  readFolds: () => invoke<string | null>("read_folds"),
  writeFolds: (content: string) => invoke<void>("write_folds", { content }),
  /** `.nixe/bookmarks.json` of the vault; null when it has none. */
  readVaultBookmarks: () => invoke<string | null>("read_vault_bookmarks"),
  /** Replaces `.nixe/bookmarks.json` (`.nixe/` is created when missing). */
  writeVaultBookmarks: (content: string) => invoke<void>("write_vault_bookmarks", { content }),
  /** `.nixe/searches.json` of the vault `root`, which must be the open one; null when it has none. */
  readVaultSearches: (root: string) => invoke<string | null>("read_vault_searches", { root }),
  /** Replaces `.nixe/searches.json` of the vault `root`, which must be the open one. */
  writeVaultSearches: (root: string, content: string) =>
    invoke<void>("write_vault_searches", { root, content }),
  /** The bookmarks of all vaults in the app data directory; null before the first save. */
  readAppBookmarks: () => invoke<string | null>("read_app_bookmarks"),
  writeAppBookmarks: (content: string) => invoke<void>("write_app_bookmarks", { content }),
  /** Shows shortcuts in the native menu: accelerator per menu item id, null for none. */
  setMenuShortcuts: (shortcuts: Record<string, string | null>) =>
    invoke<number>("set_menu_shortcuts", { shortcuts }),
  /** The path of `nixe.log` (#412). */
  logPath: () => invoke<string>("log_path"),
  /** The text of `nixe.log`, newest lines last; `lines` keeps only the last ones. */
  logRead: (lines?: number) => invoke<string>("log_read", { lines: lines ?? null }),
  /** Puts a log level in effect without a restart; resolves to the level in effect. */
  logSetLevel: (level: string) => invoke<string>("log_set_level", { level }),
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
  /**
   * Saves a photo of *Take photo* (#1397): the original into the photo library of the device first (iOS),
   * then into the inbox as `saveToInbox`; `originalKept` is false without the access or on another system.
   */
  saveCameraPhoto: (name: string, bytes: number[]) =>
    invoke<Attached & { originalKept: boolean }>("save_camera_photo", { name, bytes }),
};
