import {
  defaultTextSize,
  detectPlatform,
  sanitizeAccent,
  sanitizeFont,
  sanitizeNames,
  sanitizeTextSize,
} from "../appearance/appearance-core";
import type { HxDensity } from "@gravionlabs/helix-ui";

import type { LanguageSetting } from "../i18n/language";
import { DEFAULT_LANGUAGE_SETTING, sanitizeLanguageSetting } from "../i18n/language";
import type { LogLevel } from "../log/log-level";
import { DEFAULT_LOG_LEVEL, sanitizeLogLevel } from "../log/log-level";
import { sanitizePageSize } from "../export/export-core";
import { sanitizeShortcuts } from "../commands/shortcuts-core";
import { clampMinutes } from "../git/auto-sync";
import { RUNS_PER_DAY_DEFAULT, sanitizeRunsPerDay } from "../scripts/triggers-core";
import {
  DEFAULT_PANEL_WIDTH,
  DEFAULT_TOC_WIDTH,
  sanitizePanelWidth,
  sanitizeTocWidth,
} from "../panel/panel-width";
import { DEFAULT_TERMINAL_HEIGHT, sanitizeTerminalHeight } from "../terminal/terminal-height";
import { DEFAULT_SKILL_AGENT, sanitizeSkillAgent } from "../skills/skills-core";
import {
  DEFAULT_MAIN_AGENT,
  sanitizeMainAgent,
  type TerminalOpenWith,
} from "../terminal/terminal-presets";
import type { LinkPreviewMode } from "../preview/preview-core";
import { sanitizeMode } from "../preview/preview-core";
import type { TreeSort } from "../workspace/tree-model";
import { sanitizeTreeSort } from "../workspace/tree-model";
import { DEFAULT_TOOLBAR_COMMANDS, sanitizeToolbarCommands } from "./toolbar-core";
import type { VaultStates } from "../workspace/recent-vaults";
import { sanitizeRecent, sanitizeStates } from "../workspace/recent-vaults";
import type { GraphChoices } from "../graph/graph-choices";
import { sanitizeGraphChoices } from "../graph/graph-choices";
import type { RecentNotes } from "../switcher/recent-notes";
import { sanitizeRecentNotes } from "../switcher/recent-notes";

/** Size of `.git` in MB above which the Git view warns (#760). */
export const DEFAULT_GIT_SIZE_LIMIT_MB = 500;

/** A whole number of MB, at least 1; anything else gives the default. */
export function sanitizeGitSizeLimit(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1)
    return DEFAULT_GIT_SIZE_LIMIT_MB;
  return Math.round(value);
}

export { DEFAULT_TOOLBAR_COMMANDS };

export type ThemeMode = "system" | "light" | "dark";

export type PropertiesDisplay = "visible" | "folded" | "hidden";

/** How a note shows: rendered while editing, the plain Markdown, or read only (#377). */
export type ViewMode = "live" | "source" | "reading";

export function sanitizeViewMode(value: unknown): ViewMode {
  return value === "source" || value === "reading" ? value : "live";
}

export function sanitizePropertiesDisplay(value: unknown): PropertiesDisplay {
  return value === "visible" || value === "folded" ? value : "hidden";
}

/** Key of the settings in `localStorage` before they moved to the app config directory. */
export const LEGACY_STORAGE_KEY = "nixe.settings";

/** The UI font sizes helix applies to the root (`provideHxSettings`), in px. */
export const UI_FONT_SIZE_MIN = 10;
export const UI_FONT_SIZE_MAX = 24;
/** The root size of nixe (`--nixe-font-size`) and of the helix density `comfortable`. */
export const DEFAULT_UI_FONT_SIZE = 14;

/** A UI font size clamped to 10–24 px; anything that is no finite positive number gives the default. */
export function sanitizeUiFontSize(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
    return DEFAULT_UI_FONT_SIZE;
  return Math.min(UI_FONT_SIZE_MAX, Math.max(UI_FONT_SIZE_MIN, value));
}

/** A helix density, or null (the density of the theme preset) for anything else. */
export function sanitizeDensity(value: unknown): HxDensity | null {
  return value === "comfortable" || value === "compact" ? value : null;
}

export function sanitizeThemeMode(value: unknown): ThemeMode {
  return value === "light" || value === "dark" || value === "system" ? value : "system";
}

export const ZOOM_MIN = 50;
export const ZOOM_MAX = 300;

/** Everything the app persists, as it is written to `settings.json` in the app config directory. */
export interface StoredSettings {
  theme: ThemeMode;
  /** Language of the UI: the system one, English or Deutsch; applies after a restart (#328). */
  language: LanguageSetting;
  math: boolean;
  sidebar: boolean;
  sidebarWidth: number;
  /** The id of the view the sidebar shows (the views registry). */
  activeView: string;
  backlinks: boolean;
  outline: boolean;
  /** Width of the right panel of the open vault, in px. */
  panelWidth: number;
  /** Width of the table of contents of a book, in px; kept per vault like `panelWidth`. */
  epubTocWidth: number;
  /** Width of the navigation column of the Links view, in px; kept per vault. */
  linksNavWidth: number;
  /** The status the Links page filters by; an unknown value reads as `unread`. */
  linksStatus: "unread" | "read" | "all";
  /** The table of contents of a book is shown; kept per vault. */
  epubTocVisible: boolean;
  /** The dimension of the last Graph tab; the next one starts with it. */
  graphDimensions: 2 | 3;
  /** The filters and colors of the last Graph tab of each recent vault (#1476). */
  graphChoices: GraphChoices;
  linkPreview: LinkPreviewMode;
  lastFolder: string | null;
  recentVaults: string[];
  /** The recently opened notes of each recent vault, vault-relative and newest first (#1407). */
  recentNotes: RecentNotes;
  vaultStates: VaultStates;
  zoom: number;
  healthExclude: string[];
  templateFolder: string;
  dailyFolder: string;
  dailyFormat: string;
  dailyTemplate: string;
  gitAuthorName: string;
  gitAuthorEmail: string;
  /** Host of a GitHub Enterprise Server that may receive the token, e.g. `ghe.example.com`. */
  gitEnterpriseHost: string;
  /** Client id of the OAuth app registered on that server, for the sign-in without `gh`. */
  gitEnterpriseClientId: string;
  autoSync: boolean;
  autoSyncMinutes: number;
  /** The Git view warns when the `.git` directory of the vault passes this size, in MB (#760). */
  gitSizeLimitMb: number;
  autoSyncOnFocus: boolean;
  autoSyncOnQuit: boolean;
  /** Branches with this prefix that are ahead of the working branch wait for review (#108); empty turns it off. */
  reviewBranchPrefix: string;
  /** Bookmarks are written into `.nixe/bookmarks.json` of the vault (#111); off keeps them in the app data. */
  bookmarksInVault: boolean;
  /** Extracting text leaves an embed (`![[note]]`) instead of a link (#113). */
  extractEmbed: boolean;
  /** Long lines of code blocks wrap instead of scrolling sideways (#245). */
  wrapCode: boolean;
  /** Typing a bracket or quote adds its partner, and a selection is wrapped by it or a Markdown mark. */
  autoPair: boolean;
  /** The editor shows a gutter with the number of every line (#1988). */
  lineNumbers: boolean;
  /** A single click opens a note in the preview tab; a double click pins it (#416). */
  previewTabs: boolean;
  /** The version of the last start, for the notice after an update (#1990); "" on a first install. */
  lastSeenVersion: string;
  /** The mode a new tab shows its note in (#377); replaces the former `sourceMode` flag. */
  defaultView: ViewMode;
  /** Export and print: a page break before every top-level heading (#119). */
  exportPageBreaks: boolean;
  /** Export and print in the dark look (#119). */
  exportDark: boolean;
  /** Page size of a PDF or print: A3, A4, A5, Letter or Legal (#119). */
  exportPageSize: string;
  /** How the properties of a note show in the document: all, one summary line or not at all (#290). */
  propertiesDisplay: PropertiesDisplay;
  /** Name of the theme file (without `.css`) in `themes/` of the app config directory; "" is the built-in look (#114). */
  appearanceTheme: string;
  /** Names of the enabled snippets of `snippets/` (#114). */
  snippets: string[];
  /** Accent color as `#rrggbb`; "" keeps the default (#114). */
  accentColor: string;
  /** Font families of the text and of the code; "" keeps the default (#114). */
  fontText: string;
  fontMono: string;
  /** Size of the note text in px, before the zoom (#374). */
  textSize: number;
  /** The note keeps the reading width of the stylesheet; off, it uses the width of its pane (#1410). */
  limitReadingWidth: boolean;
  /** Font family of the UI (helix Appearance page); "" keeps the default (#728). */
  uiFontFamily: string;
  /** Root font size of the UI in px, 10–24 (#728). */
  uiFontSize: number;
  /** Density of the UI; null is the one of the theme preset (#728). */
  density: HxDensity | null;
  /** Order of the file tree (#230). */
  treeSort: TreeSort;
  /** The file tree shows the Git status of the notes (#248). */
  treeGitStatus: boolean;
  /** File name globs the file tree leaves out (#676). */
  treeHidden: string[];
  /** The file tree shows the files `treeHidden` names too. */
  treeShowAll: boolean;
  /** The editor shows the formatting toolbox at its bottom edge (#1211). */
  formattingToolbox: boolean;
  /** The command ids of the toolbar buttons, in their order (#1213). */
  toolbarCommands: string[];
  /** Shortcut of a command id that differs from its default; "" means removed. */
  shortcuts: Record<string, string>;
  /** The agent scripts pinned to the toolbar, by vault folder (#792). */
  scriptPins: Record<string, string[]>;
  /** Folder triggers of agent scripts run (#794); read by the Rust core. */
  scriptTriggersEnabled: boolean;
  /** Triggered runs per script in 24 hours, 1 to 96; read by the Rust core. */
  scriptTriggerRunsPerDay: number;
  /** Global shortcut (Tauri accelerator) that opens the capture window; "" turns capture off (#118). */
  captureShortcut: string;
  /** Where a capture goes: today's daily note or a new note in the inbox folder. */
  captureTarget: CaptureTarget;
  /** Vault-relative inbox folder; "" uses the new-note folder of the vault, else `Inbox`. */
  captureInbox: string;
  /** Vault-relative template note of a new inbox note; `{{content}}` marks the text. */
  captureTemplate: string;
  /** The terminal may be used (#360); off by default, because it runs commands with the rights of the user. */
  terminalEnabled: boolean;
  /** Level of the log file (#412): error, warn, info or debug. */
  logLevel: LogLevel;
  /** The user has confirmed once that the terminal runs arbitrary code. */
  terminalConfirmed: boolean;
  /** The bottom panel with the terminal is shown. */
  terminalVisible: boolean;
  /** Height of the bottom panel, in px. */
  terminalHeight: number;
  /** Id of the agent preset the toolbar of the terminal panel opens with one click. */
  terminalMainAgent: string;
  /** What the first tab of the terminal panel runs: the main agent (#1361) or the shell. */
  terminalOpenWith: TerminalOpenWith;
  /** Id of the agent that runs the skills of the vault (#1122); the table is in the Rust core. */
  skillAgent: string;
}

export type CaptureTarget = "daily" | "inbox";

export const DEFAULT_SETTINGS: StoredSettings = {
  theme: "system",
  language: DEFAULT_LANGUAGE_SETTING,
  math: true,
  sidebar: true,
  sidebarWidth: 260,
  activeView: "files",
  backlinks: false,
  outline: false,
  panelWidth: DEFAULT_PANEL_WIDTH,
  epubTocWidth: DEFAULT_TOC_WIDTH,
  linksNavWidth: DEFAULT_TOC_WIDTH,
  linksStatus: "unread",
  epubTocVisible: true,
  graphDimensions: 2,
  graphChoices: {},
  linkPreview: "modifier",
  lastFolder: null,
  recentVaults: [],
  recentNotes: {},
  vaultStates: {},
  zoom: 100,
  healthExclude: [],
  templateFolder: "",
  dailyFolder: "",
  dailyFormat: "",
  dailyTemplate: "",
  gitAuthorName: "",
  gitAuthorEmail: "",
  gitEnterpriseHost: "",
  gitEnterpriseClientId: "",
  autoSync: false,
  autoSyncMinutes: 10,
  gitSizeLimitMb: DEFAULT_GIT_SIZE_LIMIT_MB,
  autoSyncOnFocus: false,
  autoSyncOnQuit: false,
  reviewBranchPrefix: "claude/",
  bookmarksInVault: false,
  extractEmbed: false,
  wrapCode: false,
  autoPair: true,
  lineNumbers: false,
  previewTabs: true,
  lastSeenVersion: "",
  defaultView: "live",
  exportPageBreaks: true,
  exportDark: false,
  exportPageSize: "A4",
  propertiesDisplay: "hidden",
  appearanceTheme: "",
  snippets: [],
  accentColor: "",
  fontText: "",
  fontMono: "",
  textSize: defaultTextSize(
    detectPlatform(typeof navigator === "undefined" ? "" : navigator.userAgent),
  ),
  limitReadingWidth: true,
  uiFontFamily: "",
  uiFontSize: DEFAULT_UI_FONT_SIZE,
  density: null,
  treeSort: "name-asc",
  treeGitStatus: true,
  treeHidden: ["CLAUDE.md", "AGENTS.md", "GEMINI.md"],
  treeShowAll: false,
  formattingToolbox: true,
  toolbarCommands: [...DEFAULT_TOOLBAR_COMMANDS],
  shortcuts: {},
  scriptPins: {},
  scriptTriggersEnabled: true,
  scriptTriggerRunsPerDay: RUNS_PER_DAY_DEFAULT,
  captureShortcut: "",
  captureTarget: "daily",
  captureInbox: "",
  captureTemplate: "",
  terminalEnabled: false,
  logLevel: DEFAULT_LOG_LEVEL,
  terminalConfirmed: false,
  terminalVisible: false,
  terminalHeight: DEFAULT_TERMINAL_HEIGHT,
  terminalMainAgent: DEFAULT_MAIN_AGENT,
  terminalOpenWith: "agent",
  skillAgent: DEFAULT_SKILL_AGENT,
};

const bool = (value: unknown, fallback: boolean): boolean =>
  typeof value === "boolean" ? value : fallback;
const text = (value: unknown, fallback: string): string =>
  typeof value === "string" ? value : fallback;
const finite = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

/** The pinned scripts by vault: lists of strings; empty lists and anything else are dropped. */
export function sanitizeScriptPins(value: unknown): Record<string, string[]> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .map(([vault, files]) => [vault, sanitizeNames(files)] as const)
      .filter(([, files]) => files.length > 0),
  );
}

/** The settings entry of `localStorage` from before the settings file, or null. */
export function readLegacy(): string | null {
  try {
    return localStorage.getItem(LEGACY_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Settings from any parsed JSON: every key that is missing or has the wrong type gets its default. */
export function sanitizeSettings(raw: unknown): StoredSettings {
  const o: Record<string, unknown> =
    raw !== null && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const d = DEFAULT_SETTINGS;
  return {
    theme: sanitizeThemeMode(o["theme"]),
    language: sanitizeLanguageSetting(o["language"]),
    math: bool(o["math"], d.math),
    sidebar: bool(o["sidebar"], d.sidebar),
    sidebarWidth: finite(o["sidebarWidth"], d.sidebarWidth),
    activeView: text(o["activeView"], d.activeView),
    backlinks: bool(o["backlinks"], d.backlinks),
    outline: o["outline"] === true,
    panelWidth: sanitizePanelWidth(o["panelWidth"]),
    epubTocWidth: sanitizeTocWidth(o["epubTocWidth"]),
    linksNavWidth: sanitizeTocWidth(o["linksNavWidth"]),
    linksStatus:
      o["linksStatus"] === "read" || o["linksStatus"] === "all" ? o["linksStatus"] : "unread",
    epubTocVisible: o["epubTocVisible"] !== false,
    graphDimensions: o["graphDimensions"] === 3 ? 3 : 2,
    graphChoices: sanitizeGraphChoices(o["graphChoices"]),
    linkPreview: sanitizeMode(o["linkPreview"]),
    lastFolder: typeof o["lastFolder"] === "string" ? o["lastFolder"] : null,
    recentVaults: sanitizeRecent(o["recentVaults"]),
    recentNotes: sanitizeRecentNotes(o["recentNotes"]),
    vaultStates: sanitizeStates(o["vaultStates"]),
    zoom: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, finite(o["zoom"], d.zoom))),
    healthExclude: Array.isArray(o["healthExclude"])
      ? o["healthExclude"].filter((v): v is string => typeof v === "string")
      : [],
    templateFolder: text(o["templateFolder"], d.templateFolder),
    dailyFolder: text(o["dailyFolder"], d.dailyFolder),
    dailyFormat: text(o["dailyFormat"], d.dailyFormat),
    dailyTemplate: text(o["dailyTemplate"], d.dailyTemplate),
    gitAuthorName: text(o["gitAuthorName"], d.gitAuthorName),
    gitAuthorEmail: text(o["gitAuthorEmail"], d.gitAuthorEmail),
    gitEnterpriseHost: text(o["gitEnterpriseHost"], d.gitEnterpriseHost),
    gitEnterpriseClientId: text(o["gitEnterpriseClientId"], d.gitEnterpriseClientId),
    autoSync: o["autoSync"] === true,
    autoSyncMinutes: clampMinutes(Number(o["autoSyncMinutes"] ?? d.autoSyncMinutes)),
    gitSizeLimitMb: sanitizeGitSizeLimit(o["gitSizeLimitMb"]),
    autoSyncOnFocus: o["autoSyncOnFocus"] === true,
    autoSyncOnQuit: o["autoSyncOnQuit"] === true,
    reviewBranchPrefix: text(o["reviewBranchPrefix"], d.reviewBranchPrefix),
    bookmarksInVault: o["bookmarksInVault"] === true,
    extractEmbed: o["extractEmbed"] === true,
    wrapCode: o["wrapCode"] === true,
    autoPair: o["autoPair"] !== false,
    lineNumbers: o["lineNumbers"] === true,
    previewTabs: o["previewTabs"] !== false,
    lastSeenVersion: typeof o["lastSeenVersion"] === "string" ? o["lastSeenVersion"] : "",
    // A stored `sourceMode: true` of an older version becomes the default view "source".
    defaultView: sanitizeViewMode(
      o["defaultView"] ?? (o["sourceMode"] === true ? "source" : undefined),
    ),
    exportPageBreaks: bool(o["exportPageBreaks"], d.exportPageBreaks),
    exportDark: o["exportDark"] === true,
    exportPageSize: sanitizePageSize(o["exportPageSize"]),
    propertiesDisplay: sanitizePropertiesDisplay(o["propertiesDisplay"]),
    appearanceTheme: text(o["appearanceTheme"], d.appearanceTheme),
    snippets: sanitizeNames(o["snippets"]),
    accentColor: sanitizeAccent(o["accentColor"]),
    fontText: sanitizeFont(o["fontText"]),
    fontMono: sanitizeFont(o["fontMono"]),
    textSize: sanitizeTextSize(o["textSize"], d.textSize),
    limitReadingWidth: bool(o["limitReadingWidth"], d.limitReadingWidth),
    uiFontFamily: sanitizeFont(o["uiFontFamily"]),
    uiFontSize: sanitizeUiFontSize(o["uiFontSize"]),
    density: sanitizeDensity(o["density"]),
    treeSort: sanitizeTreeSort(o["treeSort"]),
    treeGitStatus: o["treeGitStatus"] !== false,
    // An empty list is a choice (hide nothing); anything that is no list gets the default.
    treeHidden: Array.isArray(o["treeHidden"]) ? sanitizeNames(o["treeHidden"]) : [...d.treeHidden],
    treeShowAll: o["treeShowAll"] === true,
    formattingToolbox: bool(o["formattingToolbox"], d.formattingToolbox),
    // An empty list is a choice (no buttons); ids without a command stay, they may come back.
    toolbarCommands: sanitizeToolbarCommands(o["toolbarCommands"]),
    shortcuts: sanitizeShortcuts(o["shortcuts"]),
    scriptPins: sanitizeScriptPins(o["scriptPins"]),
    scriptTriggersEnabled: bool(o["scriptTriggersEnabled"], d.scriptTriggersEnabled),
    scriptTriggerRunsPerDay: sanitizeRunsPerDay(o["scriptTriggerRunsPerDay"]),
    captureShortcut: text(o["captureShortcut"], d.captureShortcut).trim(),
    captureTarget: o["captureTarget"] === "inbox" ? "inbox" : "daily",
    captureInbox: text(o["captureInbox"], d.captureInbox),
    captureTemplate: text(o["captureTemplate"], d.captureTemplate),
    terminalEnabled: o["terminalEnabled"] === true,
    logLevel: sanitizeLogLevel(o["logLevel"]),
    terminalConfirmed: o["terminalConfirmed"] === true,
    terminalVisible: o["terminalVisible"] === true,
    terminalHeight: sanitizeTerminalHeight(o["terminalHeight"]),
    terminalMainAgent: sanitizeMainAgent(o["terminalMainAgent"]),
    terminalOpenWith: o["terminalOpenWith"] === "shell" ? "shell" : "agent",
    skillAgent: sanitizeSkillAgent(o["skillAgent"]),
  };
}

/** Parses JSON text; null when it is missing or not valid JSON. */
function parseJson(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export interface LoadedSettings {
  settings: StoredSettings;
  /** Where they came from: the file, the old `localStorage` entry (to be migrated) or nothing (defaults). */
  source: "file" | "legacy" | "defaults";
  /** The file exists but is no JSON object; it must not be overwritten. */
  damaged: boolean;
}

/**
 * The settings to start with. The settings file wins; without one (first start after the update)
 * the old `localStorage` entry is migrated; without that the defaults apply. A file that is no
 * JSON object does not stop the app from starting, but is flagged `damaged` and left untouched.
 */
export function loadSettings(file: string | null, legacy: string | null): LoadedSettings {
  const isObject = (v: unknown) => v !== null && typeof v === "object" && !Array.isArray(v);
  const fromFile = parseJson(file);
  if (isObject(fromFile))
    return { settings: sanitizeSettings(fromFile), source: "file", damaged: false };
  const damaged = file !== null;
  const fromLegacy = parseJson(legacy);
  if (isObject(fromLegacy))
    return { settings: sanitizeSettings(fromLegacy), source: "legacy", damaged };
  return { settings: sanitizeSettings(null), source: "defaults", damaged };
}

export function serializeSettings(settings: StoredSettings): string {
  return JSON.stringify(settings, null, 2);
}
