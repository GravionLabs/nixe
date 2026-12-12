import type { CssFile } from "../appearance/appearance-core";
import {
  TEXT_SIZE_MAX,
  TEXT_SIZE_MIN,
  sanitizeAccent,
  sanitizeFont,
  sanitizeTextSize,
} from "../appearance/appearance-core";
import { LANGUAGE_SETTINGS, sanitizeLanguageSetting } from "../i18n/language";
import { LOG_LEVELS, sanitizeLogLevel } from "../log/log-level";
import type { ObsidianSetting } from "../file/backend";
import type { Command } from "../commands/command-registry";
import { SAVED_SEARCH_COMMAND_PREFIX } from "../index/saved-search-commands.service";
import { PAGE_SIZES, sanitizePageSize } from "../export/export-core";
import { clampMinutes } from "../git/auto-sync";
import { BUILTIN_LOCATIONS } from "./locations.service";
import type { PluginEntry } from "../plugins/plugin-discovery";
import { sanitizeMode } from "../preview/preview-core";
import { RUNS_PER_DAY_MAX, RUNS_PER_DAY_MIN, sanitizeRunsPerDay } from "../scripts/triggers-core";
import { sanitizeSkillAgent } from "../skills/skills-core";
import type { TemplateRef } from "@angular/core";
import type {
  HxCustomSettingItem,
  HxSettingItem,
  HxSettingsGroup,
  HxSettingsPage,
  HxSettingsSection,
} from "@gravionlabs/helix-app";
import { HX_SETTINGS_GROUP_APPEARANCE, HX_SETTINGS_GROUP_GENERAL } from "@gravionlabs/helix-app";
import type {
  GitTokenSetting,
  LocationsSetting,
  ShortcutSetting,
  ToolbarSetting,
} from "./setting-rows";
import type { SettingsService } from "./settings.service";
import { ZOOM_MAX, ZOOM_MIN } from "./settings.service";
import { TERMINAL_PRESETS, sanitizeMainAgent } from "../terminal/terminal-presets";
import {
  DEFAULT_TOOLBAR_COMMANDS,
  sanitizeGitSizeLimit,
  sanitizePropertiesDisplay,
  sanitizeViewMode,
} from "./settings-core";

/** What the built-in settings read besides the settings themselves. */
export interface SectionSources {
  settings: SettingsService;
  /** The Obsidian settings of the open vault; null when no vault is open. */
  obsidian: () => readonly ObsidianSetting[] | null;
  commands: () => readonly Command[];
  /** Restarts the app, so a changed language applies (#328). */
  restart?: () => void;
  /** The running app version; empty until known. */
  version: () => string;
  /** The folder of `nixe.log`; absent or empty where there is no log file. */
  logFolder?: () => string;
  /** The access token of the Git sync; without it the Sync page has no token entry. */
  git?: {
    tokenStored: () => boolean;
    tokenPrompt: () => "required" | "failed" | null;
    saveToken: (token: string) => Promise<void>;
    deleteToken: () => Promise<void>;
    cancelTokenPrompt: () => void;
    gh?: GitTokenSetting["gh"];
  };
  /** The folder roles of the open vault (#446); without them the Vault page only says so. */
  roles?: () => readonly {
    role: string;
    path: string;
    description: string | null;
    missing: boolean;
  }[];
  /** `inbox.convert` of the open vault (#949): `get` is null without a vault, so the switch is not shown. */
  inboxConvert?: { get: () => boolean | null; set: (on: boolean) => Promise<void> };
  /** Opens the editor of `.nixe/config.json` (#1091); without it no button is shown. */
  editConfig?: () => void;
  /** The skills of the vault (#445); without them, or while the vault has no `skills-lock.json`, no button is shown. */
  skills?: { available: () => boolean; update: () => void };
  /** The agents that can run a skill (#1122); without them the setting is not shown. */
  skillAgents?: () => readonly { id: string; label: string; available: boolean }[];
  /** The own location variables of this device (#495); without it the Locations section is absent. */
  locations?: {
    variables: () => readonly { name: string; path: string }[];
    save: (name: string, path: string, previous: string | null) => Promise<void>;
    remove: (name: string) => Promise<void>;
  };
  /** The terminal (#360); absent where there is none (iOS), so the setting is not shown. */
  terminal?: {
    setEnabled: (value: boolean) => Promise<boolean>;
    /** The agent presets whose CLI is installed; null while not yet checked (#1361). */
    installed?: () => ReadonlySet<string> | null;
  };
  /** The plugins of the open vault (#910); without them their page is not shown. */
  plugins?: {
    list: () => readonly PluginEntry[];
    error: () => string | null;
    /** The error of a plugin that failed while it ran; it can still be switched. */
    failure: (id: string) => string | null;
    /** Enabling asks the user first; resolves once the answer is saved or declined. */
    setEnabled: (id: string, on: boolean) => Promise<void>;
  };
  /** Agent scripts exist (desktop only): without them their page is not shown. */
  scripts?: boolean;
  /** The theme and snippet files and the folder they live in (#114); none without the appearance service. */
  appearance?: {
    themes: () => readonly CssFile[];
    snippets: () => readonly CssFile[];
    folder: () => string;
  };
}

/** Comma-separated list as typed in a text field. */
export function parseList(value: string): string[] {
  return value
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}

/** Comma-separated globs as typed in a text field; a comma inside `{a,b}` belongs to its glob. */
export function parseGlobList(value: string): string[] {
  return value
    .split(/,(?![^{}]*\})/)
    .map((v) => v.trim())
    .filter(Boolean);
}

/** The shown form of an Obsidian setting that the file does not set; read at the call, after the translation is loaded. */
export const notSet = (): string => $localize`:@@settings.common.notSet:Not set`;

/** The templates of the rows with a component of their own, declared by the host of the settings view. */
export interface SettingRowTemplates {
  shortcut: TemplateRef<unknown>;
  token: TemplateRef<unknown>;
  locations: TemplateRef<unknown>;
  toolbar: TemplateRef<unknown>;
}

/** A `custom` item with the data its row component takes as `item`. */
export interface CustomSettingRow<T> extends HxCustomSettingItem {
  readonly row: T;
}

/** The groups of nixe in the helix settings tree; helix adds "Appearance & Behavior" (0) and "General" (1000). */
export const settingsGroups = (): readonly HxSettingsGroup[] => [
  { id: "editor", title: $localize`:@@settings.groups.editor:Editor`, order: 100 },
  { id: "vault", title: $localize`:@@settings.groups.vault:Vault`, order: 200 },
  { id: "sync-tools", title: $localize`:@@settings.groups.sync:Sync & Tools`, order: 300 },
];

/** Page ids of the old flat sections that are gone, mapped to the page that has their settings now. */
export const RETIRED_PAGES: readonly (readonly [string, string])[] = [["general", "about"]];

/** The settings of nixe for the helix registry: its pages and the sections it adds to the Appearance page. */
export interface BuiltinSettings {
  groups: readonly HxSettingsGroup[];
  pages: readonly HxSettingsPage[];
  /** Notes, Themes and snippets and Toolbar, after helix's Theme and Fonts (`appearance.extraSections`). */
  appearanceSections: () => readonly HxSettingsSection[];
}

/**
 * The built-in groups, pages and items. `rows` gives the templates of the custom rows (shortcuts, token,
 * locations, toolbar); while it is null, those rows are left out.
 */
export function builtinSettings(
  src: SectionSources,
  rows: () => SettingRowTemplates | null,
): BuiltinSettings {
  const s = src.settings;
  const terminal = src.terminal;
  const toggle = (
    id: string,
    label: string,
    signal: { (): boolean; set(v: boolean): void },
    description?: string,
    keywords?: string[],
  ): HxSettingItem => ({
    kind: "toggle",
    id,
    label,
    description,
    keywords,
    get: () => signal(),
    set: (v) => signal.set(v),
  });
  const text = (
    id: string,
    label: string,
    signal: { (): string; set(v: string): void },
    description?: string,
    placeholder?: string,
    keywords?: string[],
  ): HxSettingItem => ({
    kind: "text",
    id,
    label,
    description,
    placeholder,
    keywords,
    get: () => signal(),
    set: (v) => signal.set(v.trim()),
  });
  /** A number field sets only a finite number; the sanitizer gets it. */
  const finite =
    (set: (v: number) => void) =>
    (v: number): void => {
      if (Number.isFinite(v)) set(v);
    };
  /** One page with one untitled section. */
  const page = (
    id: string,
    group: string,
    title: string,
    order: number,
    items: () => readonly HxSettingItem[],
  ): HxSettingsPage => ({
    id,
    group,
    title,
    order,
    sections: () => [{ id, items: items() }],
  });
  const custom = <T>(
    template: (t: SettingRowTemplates) => TemplateRef<unknown>,
    item: Omit<CustomSettingRow<T>, "kind" | "template">,
  ): CustomSettingRow<T>[] => {
    const templates = rows();
    return templates ? [{ ...item, kind: "custom", template: template(templates) }] : [];
  };

  const appearanceSections = (): HxSettingsSection[] => {
    const notes: HxSettingsSection = {
      id: "notes",
      title: $localize`:@@settings.appearance.notes.title:Notes`,
      items: [
        {
          kind: "number",
          id: "zoom",
          label: $localize`:@@settings.appearance.zoom.label:Zoom`,
          description: $localize`:@@settings.appearance.zoom.description:In percent; 100 is the actual size.`,
          keywords: ["size", "scale"],
          min: ZOOM_MIN,
          max: ZOOM_MAX,
          get: () => s.zoom(),
          set: finite((v) => s.zoom.set(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(v))))),
        },
        {
          kind: "text",
          id: "font-text",
          label: $localize`:@@settings.appearance.fontText.label:Text font`,
          description: $localize`:@@settings.appearance.fontText.description:A CSS font-family list. Empty keeps the default.`,
          placeholder: "Inter, sans-serif",
          keywords: ["font", "typeface"],
          get: () => s.fontText(),
          set: (v) => s.fontText.set(sanitizeFont(v)),
        },
        {
          kind: "number",
          id: "text-size",
          label: $localize`:@@settings.appearance.textSize.label:Text size`,
          description: $localize`:@@settings.appearance.textSize.description:Size of the note text in px; the zoom multiplies it.`,
          keywords: ["font", "size", "scale"],
          min: TEXT_SIZE_MIN,
          max: TEXT_SIZE_MAX,
          get: () => s.textSize(),
          set: (v) => s.textSize.set(sanitizeTextSize(v, s.textSize())),
        },
        toggle(
          "limit-reading-width",
          $localize`:@@settings.appearance.readingWidth.label:Limit reading width`,
          s.limitReadingWidth,
          $localize`:@@settings.appearance.readingWidth.description:Off, the note uses the full width of its pane.`,
          ["width", "line length", "column"],
        ),
        {
          kind: "text",
          id: "font-mono",
          label: $localize`:@@settings.appearance.fontMono.label:Code font`,
          description: $localize`:@@settings.appearance.fontMono.description:A CSS font-family list for code. Empty keeps the default.`,
          placeholder: "JetBrains Mono, monospace",
          keywords: ["font", "monospace", "typeface"],
          get: () => s.fontMono(),
          set: (v) => s.fontMono.set(sanitizeFont(v)),
        },
      ],
    };
    const toolbarItems = custom<ToolbarSetting>((t) => t.toolbar, {
      id: "toolbar-buttons",
      label: $localize`:@@settings.appearance.toolbar.label:Toolbar buttons`,
      description: $localize`:@@settings.appearance.toolbar.description:The commands with a button at the end of the toolbar, in their order.`,
      keywords: ["toolbar", "button", "command", "icon"],
      row: {
        id: "toolbar-buttons",
        ids: () => s.toolbarCommands(),
        commands: () => src.commands(),
        set: (ids) => s.toolbarCommands.set(ids),
        reset: () => s.toolbarCommands.set([...DEFAULT_TOOLBAR_COMMANDS]),
      },
    });
    const toolbar: HxSettingsSection[] = toolbarItems.length
      ? [
          {
            id: "toolbar",
            title: $localize`:@@settings.appearance.toolbar.title:Toolbar`,
            items: toolbarItems,
          },
        ]
      : [];
    const a = src.appearance;
    if (!a) return [notes, ...toolbar];
    const snippets: HxSettingItem[] = a.snippets().map((f) => ({
      kind: "toggle" as const,
      id: `snippet-${f.name}`,
      label: f.name,
      description: $localize`:@@settings.appearance.snippet.description:CSS snippet; reloads when the file changes.`,
      keywords: ["css", "snippet"],
      get: () => s.snippets().includes(f.name),
      set: (on: boolean) =>
        s.snippets.update((l) =>
          on ? [...l.filter((n) => n !== f.name), f.name] : l.filter((n) => n !== f.name),
        ),
    }));
    return [
      notes,
      {
        id: "themes",
        title: $localize`:@@settings.appearance.themes.title:Themes and snippets`,
        items: [
          {
            kind: "select",
            id: "theme-file",
            label: $localize`:@@settings.appearance.themeFile.label:Custom theme`,
            description: $localize`:@@settings.appearance.themeFile.description:A CSS file in the themes folder. It changes the look at once.`,
            keywords: ["css", "look", "skin"],
            options: [
              { value: "", label: $localize`:@@settings.appearance.themeFile.none:None` },
              ...a.themes().map((t) => ({ value: t.name, label: t.name })),
            ],
            get: () => s.appearanceTheme(),
            set: (v) => s.appearanceTheme.set(v),
          },
          {
            kind: "text",
            id: "accent-color",
            label: $localize`:@@settings.appearance.accent.label:Accent color`,
            description: $localize`:@@settings.appearance.accent.description:A color like #4f46e5. Empty keeps the default.`,
            placeholder: "#4f46e5",
            keywords: ["colour", "primary", "highlight"],
            get: () => s.accentColor(),
            set: (v) => s.accentColor.set(sanitizeAccent(v)),
          },
          {
            kind: "readonly",
            id: "appearance-folder",
            label: $localize`:@@settings.appearance.folder.label:Themes and snippets folder`,
            description: $localize`:@@settings.appearance.folder.description:Put theme files into \`themes/\` and snippets into \`snippets/\` of this folder. Obsidian themes and snippets are not loaded.`,
            keywords: ["css", "folder", "directory", "obsidian"],
            value: () => a.folder() || $localize`:@@settings.common.unknown:Unknown`,
          },
          ...snippets,
        ],
      },
      ...toolbar,
    ];
  };

  const panels = page(
    "panels",
    HX_SETTINGS_GROUP_APPEARANCE,
    $localize`:@@settings.panels.page:Panels`,
    10,
    () => [
      toggle(
        "sidebar",
        $localize`:@@settings.panels.sidebar.label:Show the sidebar`,
        s.sidebarVisible,
        $localize`:@@settings.panels.sidebar.description:The file tree of the vault.`,
        ["files", "tree"],
      ),
      toggle(
        "tree-git-status",
        $localize`:@@settings.panels.gitStatus.label:Git status in the file tree`,
        s.treeGitStatus,
        $localize`:@@settings.panels.gitStatus.description:Mark changed, added and untracked notes with a letter and a color, and their folders with a dot.`,
        ["git", "decoration", "files", "modified"],
      ),
      {
        kind: "text",
        id: "tree-hidden",
        label: $localize`:@@settings.panels.hidden.label:Files hidden in the file tree`,
        description: $localize`:@@settings.panels.hidden.description:File name patterns (globs), separated by commas. Quick open, search and links still find these files.`,
        placeholder: "CLAUDE.md, AGENTS.md, GEMINI.md",
        keywords: ["hide", "glob", "agent", "files", "tree"],
        get: () => s.treeHidden().join(", "),
        set: (v: string) => s.treeHidden.set(parseGlobList(v)),
      },
      toggle(
        "tree-show-all",
        $localize`:@@settings.panels.showAll.label:Show all files`,
        s.treeShowAll,
        $localize`:@@settings.panels.showAll.description:Show the hidden files in the file tree too.`,
        ["hidden", "agent", "files", "tree"],
      ),
      toggle(
        "backlinks",
        $localize`:@@settings.panels.backlinks.label:Show the backlinks panel`,
        s.backlinksVisible,
        $localize`:@@settings.panels.backlinks.description:Notes that link to the open note.`,
        ["links"],
      ),
      toggle(
        "outline",
        $localize`:@@settings.panels.outline.label:Show the outline panel`,
        s.outlineVisible,
        $localize`:@@settings.panels.outline.description:The headings of the open note.`,
        ["headings", "toc"],
      ),
      toggle(
        "formatting-toolbox",
        $localize`:@@settings.panels.formattingToolbox.label:Formatting toolbox`,
        s.formattingToolbox,
        $localize`:@@settings.panels.formattingToolbox.description:The formatting buttons at the bottom of the editor.`,
        ["toolbar", "bold", "heading", "editor"],
      ),
    ],
  );

  /** A key of a view that cannot be changed. */
  const fixedKey = (id: string, label: string, value: string): HxSettingItem => ({
    kind: "readonly",
    id,
    label,
    keywords: ["keyboard", "key", "shortcut", "links"],
    value: () => value,
  });
  const shortcuts: HxSettingsPage = {
    id: "shortcuts",
    group: HX_SETTINGS_GROUP_APPEARANCE,
    title: $localize`:@@settings.shortcuts.page:Shortcuts`,
    order: 20,
    sections: () => [
      {
        id: "shortcuts",
        items: src
          .commands()
          // The commands of the saved searches differ per vault: no shortcut for them.
          .filter((c) => !c.id.startsWith(SAVED_SEARCH_COMMAND_PREFIX))
          .sort((a, b) => a.title.localeCompare(b.title))
          .flatMap((c) =>
            custom<ShortcutSetting>((t) => t.shortcut, {
              id: `shortcut-${c.id}`,
              label: c.title,
              keywords: ["keyboard", "key", "binding", "shortcut", c.title, c.id],
              row: { id: `shortcut-${c.id}`, label: c.title, commandId: c.id },
            }),
          ),
      },
      {
        id: "shortcuts-links",
        title: $localize`:@@settings.shortcuts.links.title:Links view (fixed keys)`,
        items: [
          fixedKey(
            "key-links-paste",
            $localize`:@@settings.shortcuts.links.paste:Save the copied URL as a link`,
            "Ctrl/Cmd+V",
          ),
          fixedKey(
            "key-links-select",
            $localize`:@@settings.shortcuts.links.select:Select a card or row`,
            "← → ↑ ↓",
          ),
          fixedKey(
            "key-links-select-more",
            $localize`:@@settings.shortcuts.links.selectMore:Add or remove a card or row, select a range`,
            "Ctrl/Cmd+click, Shift+click, Shift+arrows",
          ),
          fixedKey(
            "key-links-select-all",
            $localize`:@@settings.shortcuts.links.selectAll:Select all shown links`,
            "Ctrl/Cmd+A",
          ),
          fixedKey(
            "key-links-select-one",
            $localize`:@@settings.shortcuts.links.selectOne:Go back to one selected link`,
            "Escape",
          ),
          fixedKey(
            "key-links-open",
            $localize`:@@settings.shortcuts.links.open:Open the selected link`,
            "Enter",
          ),
          fixedKey(
            "key-links-delete",
            $localize`:@@settings.shortcuts.links.delete:Delete the selected links`,
            "Delete",
          ),
          fixedKey(
            "key-links-rename",
            $localize`:@@settings.shortcuts.links.rename:Edit the title of the selected link`,
            "F2",
          ),
          fixedKey(
            "key-links-read",
            $localize`:@@settings.shortcuts.links.read:Mark the selected link read or unread`,
            "R",
          ),
          fixedKey(
            "key-links-pin",
            $localize`:@@settings.shortcuts.links.pin:Pin or unpin the selected link`,
            "P",
          ),
          fixedKey(
            "key-links-move",
            $localize`:@@settings.shortcuts.links.move:Move the selected link to a collection`,
            "M",
          ),
          fixedKey(
            "key-links-edit",
            $localize`:@@settings.shortcuts.links.edit:Edit the selected link`,
            "E",
          ),
          fixedKey(
            "key-links-copy",
            $localize`:@@settings.shortcuts.links.copy:Copy the URL of the selected link`,
            "C",
          ),
          fixedKey(
            "key-links-original",
            $localize`:@@settings.shortcuts.links.original:Open the original page of the selected link`,
            "O",
          ),
          fixedKey(
            "key-links-search",
            $localize`:@@settings.shortcuts.links.search:Go to Search for Links`,
            "/",
          ),
          fixedKey("key-links-new", $localize`:@@settings.shortcuts.links.new:Open New link`, "N"),
        ],
      },
    ],
  };

  const editor = page("editor", "editor", $localize`:@@settings.groups.editor:Editor`, 10, () => [
    toggle(
      "math",
      $localize`:@@settings.editor.math.label:LaTeX math`,
      s.math,
      $localize`:@@settings.editor.math.description:Render $…$ and $$…$$ with KaTeX.`,
      ["formula", "katex"],
    ),
    toggle(
      "wrap-code",
      $localize`:@@settings.editor.wrapCode.label:Wrap lines in code blocks`,
      s.wrapCode,
      $localize`:@@settings.editor.wrapCode.description:Wrap long lines instead of scrolling sideways.`,
      ["code", "scroll", "horizontal"],
    ),
    toggle(
      "preview-tabs",
      $localize`:@@settings.editor.previewTabs.label:Open notes in a preview tab`,
      s.previewTabs,
      $localize`:@@settings.editor.previewTabs.description:A click opens a note in the italic preview tab, the next click replaces it; a double click, an edit or a save keeps the tab. Off: every click opens a note in a tab that stays.`,
      ["tab", "single click", "double click", "pin", "italic"],
    ),
    {
      kind: "select",
      id: "link-preview",
      label: $localize`:@@settings.editor.linkPreview.label:Link preview`,
      description: $localize`:@@settings.editor.linkPreview.description:Preview a note when hovering a link to it.`,
      keywords: ["hover", "popover"],
      options: [
        {
          value: "modifier",
          label: $localize`:@@settings.editor.linkPreview.modifier:Only with ⌘/Ctrl held`,
        },
        { value: "always", label: $localize`:@@settings.editor.linkPreview.always:Always` },
      ],
      get: () => s.linkPreview(),
      set: (v) => s.linkPreview.set(sanitizeMode(v)),
    },
    {
      kind: "select",
      id: "default-view",
      label: $localize`:@@settings.editor.defaultView.label:Default view for notes`,
      description: $localize`:@@settings.editor.defaultView.description:The mode a new tab opens its note in. Each tab keeps its own mode.`,
      keywords: ["reading", "source", "live preview", "read only", "mode"],
      options: [
        { value: "live", label: $localize`:@@settings.editor.defaultView.live:Live preview` },
        { value: "source", label: $localize`:@@settings.editor.defaultView.source:Source` },
        { value: "reading", label: $localize`:@@settings.editor.defaultView.reading:Reading` },
      ],
      get: () => s.defaultView(),
      set: (v) => s.defaultView.set(sanitizeViewMode(v)),
    },
    {
      kind: "select",
      id: "properties-display",
      label: $localize`:@@settings.editor.properties.label:Properties in document`,
      description: $localize`:@@settings.editor.properties.description:How the properties of a note show above its text.`,
      keywords: ["frontmatter", "fold", "hide", "yaml"],
      options: [
        { value: "visible", label: $localize`:@@settings.editor.properties.visible:Visible` },
        { value: "folded", label: $localize`:@@settings.editor.properties.folded:Folded` },
        { value: "hidden", label: $localize`:@@settings.editor.properties.hidden:Hidden` },
      ],
      get: () => s.propertiesDisplay(),
      set: (v) => s.propertiesDisplay.set(sanitizePropertiesDisplay(v)),
    },
  ]);

  const exportPage = page(
    "export",
    "editor",
    $localize`:@@settings.export.page:Export and print`,
    20,
    () => [
      toggle(
        "export-page-breaks",
        $localize`:@@settings.export.pageBreaks.label:Page break before top-level headings`,
        s.exportPageBreaks,
        $localize`:@@settings.export.pageBreaks.description:Each \`# Heading\` starts a new page in a PDF or a print.`,
        ["pdf", "print", "page"],
      ),
      toggle(
        "export-dark",
        $localize`:@@settings.export.dark.label:Dark look`,
        s.exportDark,
        $localize`:@@settings.export.dark.description:Export and print with the dark colors instead of the light ones.`,
        ["pdf", "print", "html", "theme"],
      ),
      {
        kind: "select",
        id: "export-page-size",
        label: $localize`:@@settings.export.pageSize.label:Page size`,
        keywords: ["pdf", "print", "paper", "a4", "letter"],
        options: PAGE_SIZES.map((v) => ({ value: v, label: v })),
        get: () => s.exportPageSize(),
        set: (v) => s.exportPageSize.set(sanitizePageSize(v)),
      },
    ],
  );

  const files = page(
    "files",
    "vault",
    $localize`:@@settings.files.page:Files and links`,
    10,
    () => {
      const obsidian = src.obsidian();
      const fromVault: HxSettingItem[] = obsidian
        ? obsidian.map((o) => ({
            kind: "readonly" as const,
            id: `obsidian-${o.id}`,
            label: o.label,
            description: o.source.startsWith(".nixe/")
              ? $localize`:@@settings.files.obsidian.nixe:Set in \`.nixe/config.json\`; edit it under Vault, “Edit vault configuration…”.`
              : $localize`:@@settings.files.obsidian.obsidian:Read from \`.obsidian/\` until Nixe imports it into \`.nixe/config.json\`; set it in \`.nixe/config.json\`, which wins.`,
            keywords: ["nixe", "obsidian", o.source],
            value: () => o.value ?? notSet(),
            source: () => o.source,
          }))
        : [
            {
              kind: "readonly" as const,
              id: "obsidian-none",
              label: $localize`:@@settings.files.none.label:Vault settings`,
              description: $localize`:@@settings.files.none.description:Open a vault to see its new-note folder, attachment folder, link format, templates and daily notes (\`.nixe/config.json\`, else \`.obsidian/\`).`,
              keywords: ["nixe", "obsidian", "attachment", "link format", "new note", "daily"],
              value: () => $localize`:@@settings.files.none.value:No vault open`,
            },
          ];
      return [
        ...fromVault,
        text(
          "template-folder",
          $localize`:@@settings.files.templateFolder.label:Template folder`,
          s.templateFolder,
          $localize`:@@settings.files.templateFolder.description:Used when neither \`.nixe/config.json\` nor \`.obsidian/templates.json\` names one.`,
          "Templates",
        ),
        text(
          "daily-folder",
          $localize`:@@settings.files.dailyFolder.label:Daily notes folder`,
          s.dailyFolder,
          $localize`:@@settings.files.daily.description:Used when neither \`.nixe/config.json\` nor \`.obsidian/daily-notes.json\` sets it.`,
        ),
        text(
          "daily-format",
          $localize`:@@settings.files.dailyFormat.label:Daily notes date format`,
          s.dailyFormat,
          $localize`:@@settings.files.daily.description:Used when neither \`.nixe/config.json\` nor \`.obsidian/daily-notes.json\` sets it.`,
          "YYYY-MM-DD",
        ),
        text(
          "daily-template",
          $localize`:@@settings.files.dailyTemplate.label:Daily notes template`,
          s.dailyTemplate,
          $localize`:@@settings.files.daily.description:Used when neither \`.nixe/config.json\` nor \`.obsidian/daily-notes.json\` sets it.`,
        ),
        {
          kind: "text",
          id: "health-exclude",
          label: $localize`:@@settings.files.healthExclude.label:Leave out of the vault health report`,
          description: $localize`:@@settings.files.healthExclude.description:Folders, separated by commas.`,
          placeholder: "Templates, Archive",
          keywords: ["health", "exclude"],
          get: () => s.healthExclude().join(", "),
          set: (v) => s.healthExclude.set(parseList(v)),
        },
        toggle(
          "bookmarks-in-vault",
          $localize`:@@settings.files.bookmarks.label:Write bookmarks into the vault`,
          s.bookmarksInVault,
          $localize`:@@settings.files.bookmarks.description:Keep them in \`.nixe/bookmarks.json\` of the vault instead of the app data. An \`.obsidian/bookmarks.json\` is still read until it is replaced.`,
          ["bookmarks", "nixe", "obsidian"],
        ),
        toggle(
          "extract-embed",
          $localize`:@@settings.files.extractEmbed.label:Leave an embed when extracting`,
          s.extractEmbed,
          $localize`:@@settings.files.extractEmbed.description:Extract selection and Extract heading leave \`![[note]]\` instead of \`[[note]]\`.`,
          ["extract", "composer", "embed"],
        ),
      ];
    },
  );

  const vault = page("vault", "vault", $localize`:@@settings.groups.vault:Vault`, 20, () => {
    const roles = src.roles?.() ?? [];
    const inbox = src.inboxConvert;
    const convert: HxSettingItem[] =
      inbox && inbox.get() !== null
        ? [
            {
              kind: "toggle",
              id: "inbox-convert",
              label: $localize`:@@settings.vault.inboxConvert.label:Shrink photos and scans in the inbox`,
              description: $localize`:@@settings.vault.inboxConvert.description:A photo or a scanned PDF pasted or dropped into the folder with the role inbox is written as a small JPEG (a scan as one per page), so the Git sync commits only the small file. A dropped file is a copy: its original outside the vault stays as it is. Stored as \`inbox.convert\` in \`.nixe/config.json\`.`,
              keywords: ["nixe", "inbox", "photo", "scan", "jpeg", "convert", "shrink"],
              get: () => inbox.get() ?? true,
              // The error is logged by the invoke; the switch stays where the file is.
              set: (on) => void inbox.set(on).catch(() => undefined),
            },
          ]
        : [];
    const update: HxSettingItem[] = src.skills?.available()
      ? [
          {
            kind: "action",
            id: "vault-skills-update",
            label: $localize`:@@settings.vault.skills.label:Skills`,
            description: $localize`:@@settings.vault.skills.description:Updates the skills of the vault with \`npx skills update -y\` in a terminal tab. A vault of the old source first installs \`vault-setup\` from GravionLabs/nixe. The changed files are ordinary changes in the Git view; nothing is committed. Needs the terminal and Node.js.`,
            keywords: ["nixe", "skills", "update", "npx", "vault-setup"],
            buttonLabel: $localize`:@@settings.vault.skills.button:Update vault skills`,
            severity: "secondary",
            run: () => src.skills?.update(),
          },
        ]
      : [];
    const agents = src.skillAgents?.() ?? [];
    const agent: HxSettingItem[] =
      agents.length > 0
        ? [
            {
              kind: "select",
              id: "skill-agent",
              label: $localize`:@@settings.vault.skillAgent.label:Agent for skills`,
              description: $localize`:@@settings.vault.skillAgent.description:The agent whose syntax *Copy call* in the Skills view uses: \`/name\` for Claude, Copilot and OpenCode, \`$name\` for Codex. An agent that is not installed can still be chosen.`,
              keywords: ["nixe", "skills", "agent", "claude", "copilot", "opencode", "codex"],
              options: agents.map((a) => ({
                value: a.id,
                label: a.available
                  ? a.label
                  : $localize`:@@settings.vault.skillAgent.missing:${a.label}:agent: (not installed)`,
              })),
              get: () => s.skillAgent(),
              set: (v) => s.skillAgent.set(sanitizeSkillAgent(v)),
            },
          ]
        : [];
    const editConfig: HxSettingItem[] =
      src.editConfig && inbox && inbox.get() !== null
        ? [
            {
              kind: "action",
              id: "vault-config-edit",
              label: $localize`:@@settings.vault.config.label:Vault configuration`,
              description: $localize`:@@settings.vault.config.description:The folder roles and the other settings of this vault are stored in \`.nixe/config.json\`. Edit it in a form; a file with faults is not saved.`,
              keywords: ["nixe", "config", "json", "folders", "roles", "edit", "configuration"],
              buttonLabel: $localize`:@@settings.vault.config.button:Edit vault configuration…`,
              severity: "secondary",
              run: () => src.editConfig?.(),
            },
          ]
        : [];
    if (roles.length === 0) {
      return [
        {
          kind: "readonly" as const,
          id: "folder-roles-none",
          label: $localize`:@@settings.vault.roles.label:Folder roles`,
          description: $localize`:@@settings.vault.roles.description:A folder role tells skills and agents where to file notes. Set one with “Set folder role…” in the context menu of a folder; it is stored in \`.nixe/config.json\`.`,
          keywords: ["nixe", "folder", "role", "inbox", "journal"],
          value: () => $localize`:@@settings.vault.roles.none:No folder roles`,
        },
        ...agent,
        ...editConfig,
        ...convert,
        ...update,
      ];
    }
    return [
      ...roles.map((r) => ({
        kind: "readonly" as const,
        id: `folder-role-${r.role}`,
        label: r.role,
        description: [
          r.description,
          r.missing
            ? $localize`:@@settings.vault.roles.missing:The folder is missing. The role is kept; set it again or restore the folder.`
            : null,
        ]
          .filter(Boolean)
          .join(" "),
        keywords: ["nixe", "folder", "role", r.path],
        value: () =>
          r.missing
            ? $localize`:@@settings.vault.roles.pathMissing:${r.path}:path: (missing)`
            : r.path,
        source: () => ".nixe/config.json",
      })),
      ...agent,
      ...editConfig,
      ...convert,
      ...update,
    ];
  });

  const capture = page("capture", "vault", $localize`:@@settings.capture.page:Capture`, 30, () => [
    text(
      "capture-shortcut",
      $localize`:@@settings.capture.shortcut.label:Global shortcut`,
      s.captureShortcut,
      $localize`:@@settings.capture.shortcut.description:Opens the capture window from anywhere on the desktop, also without a Nixe window. Leave empty to turn capture off. With a shortcut set, Nixe keeps running in the tray when its window closes; quit it there.`,
      "CommandOrControl+Shift+Space",
    ),
    {
      kind: "select",
      id: "capture-target",
      label: $localize`:@@settings.capture.target.label:Save captures to`,
      options: [
        { value: "daily", label: $localize`:@@settings.capture.target.daily:Today's daily note` },
        {
          value: "inbox",
          label: $localize`:@@settings.capture.target.inbox:A new note in the inbox folder`,
        },
      ],
      get: () => s.captureTarget(),
      set: (v) => s.captureTarget.set(v === "inbox" ? "inbox" : "daily"),
    },
    text(
      "capture-inbox",
      $localize`:@@settings.capture.inbox.label:Inbox folder`,
      s.captureInbox,
      $localize`:@@settings.capture.inbox.description:Vault-relative. Empty uses the new-note folder of the vault, else \`Inbox\`.`,
      "Inbox",
    ),
    text(
      "capture-template",
      $localize`:@@settings.capture.template.label:Inbox note template`,
      s.captureTemplate,
      $localize`:@@settings.capture.template.description:A note of the vault; \`{{content}}\` marks where the text goes, \`{{title}}\`, \`{{date}}\` and \`{{time}}\` work too. The daily note keeps its own template.`,
      "Templates/Capture",
    ),
  ]);

  const l = src.locations;
  const locations = l
    ? [
        page("locations", "vault", $localize`:@@settings.locations.page:Locations`, 40, () => {
          const variables = l.variables();
          return custom<LocationsSetting>((t) => t.locations, {
            id: "location-variables",
            label: $localize`:@@settings.locations.label:Location variables of this device`,
            description: $localize`:@@settings.locations.description:A name for a folder on this device, like Books = D:\\Cloud\\Books. A workspace root written as $Books/notes finds its folder here on every device. They stay on this device, not in a workspace or the vault. Home, Documents, OneDrive and iCloud are built in.`,
            keywords: [
              "location",
              "variable",
              "folder",
              "path",
              "root",
              "workspace",
              "device",
              "onedrive",
              "icloud",
              "$",
              ...variables.flatMap((v) => [v.name, v.path]),
            ],
            row: {
              id: "location-variables",
              variables: () => l.variables(),
              save: l.save,
              remove: l.remove,
              reserved: BUILTIN_LOCATIONS,
            },
          });
        }),
      ]
    : [];

  const plugins = src.plugins;
  const pluginFailure = (id: string): string | null => {
    const error = plugins?.failure(id) ?? null;
    return error === null
      ? null
      : $localize`:@@settings.plugins.failed:The plugin failed: ${error}:error:`;
  };
  const pluginItems = (list: readonly PluginEntry[]): HxSettingItem[] =>
    list.map((p) => ({
      kind: "toggle",
      id: `plugin-${p.id}`,
      label: p.name,
      description: p.error ?? pluginFailure(p.id) ?? `${p.id} ${p.version}`,
      keywords: ["plugin", "obsidian", "extension", p.id],
      disabled: () => p.error !== null,
      get: () => p.enabled,
      set: (on) => plugins?.setEnabled(p.id, on),
    }));
  const pluginsPage: HxSettingsPage[] = plugins
    ? [
        {
          id: "plugins",
          group: "vault",
          title: $localize`:@@settings.plugins.page:Plugins`,
          order: 50,
          sections: () => {
            const list = plugins.list();
            return [
              {
                id: "plugins",
                description:
                  plugins.error() ??
                  $localize`:@@settings.plugins.description:The plugins in \`.nixe/plugins/\` of this vault. A plugin is disabled until you enable it on this device. This version of Nixe does not run plugins yet.`,
                items:
                  list.length > 0
                    ? pluginItems(list)
                    : [
                        {
                          kind: "readonly",
                          id: "plugins-none",
                          label: $localize`:@@settings.plugins.page:Plugins`,
                          keywords: ["plugin", "obsidian", "extension"],
                          value: () => $localize`:@@settings.plugins.none:No plugins`,
                        },
                      ],
              },
            ];
          },
        },
      ]
    : [];

  const git = src.git;
  const sync: HxSettingsPage = {
    id: "sync",
    group: "sync-tools",
    title: $localize`:@@settings.sync.page:Sync`,
    order: 10,
    sections: () => [
      {
        id: "github",
        title: "GitHub",
        items: [
          ...(git
            ? custom<GitTokenSetting>((t) => t.token, {
                id: "git-token",
                label: $localize`:@@settings.sync.token.label:Access token`,
                description: $localize`:@@settings.sync.token.description:A personal access token to reach GitHub. It is kept in the system keychain.`,
                keywords: [
                  "git",
                  "github",
                  "token",
                  "password",
                  "key",
                  "keychain",
                  "login",
                  "sync",
                ],
                row: {
                  id: "git-token",
                  stored: git.tokenStored,
                  prompt: git.tokenPrompt,
                  save: git.saveToken,
                  remove: git.deleteToken,
                  cancelPrompt: git.cancelTokenPrompt,
                  gh: git.gh,
                },
              })
            : []),
          text(
            "git-enterprise-host",
            $localize`:@@settings.sync.enterprise.label:GitHub Enterprise host`,
            s.gitEnterpriseHost,
            $localize`:@@settings.sync.enterprise.description:Host of a GitHub Enterprise Server that may receive the token, for example ghe.example.com. Leave empty for github.com only.`,
            "ghe.example.com",
            ["git", "github", "enterprise", "ghe", "host", "server", "sync"],
          ),
          text(
            "git-enterprise-client-id",
            $localize`:@@settings.sync.clientId.label:GitHub Enterprise client ID`,
            s.gitEnterpriseClientId,
            $localize`:@@settings.sync.clientId.description:Client ID of the OAuth app registered on that server, with the device flow enabled. It is needed to sign in there without the GitHub CLI.`,
            undefined,
            ["git", "github", "enterprise", "ghe", "oauth", "client", "login", "sync"],
          ),
          text(
            "git-author-name",
            $localize`:@@settings.sync.authorName.label:Commit author name`,
            s.gitAuthorName,
            $localize`:@@settings.sync.author.description:Used when the Git config of the vault has none.`,
            undefined,
            ["git", "author", "name", "sync"],
          ),
          text(
            "git-author-email",
            $localize`:@@settings.sync.authorEmail.label:Commit author email`,
            s.gitAuthorEmail,
            $localize`:@@settings.sync.author.description:Used when the Git config of the vault has none.`,
            undefined,
            ["git", "author", "email", "sync"],
          ),
        ],
      },
      {
        id: "auto-sync",
        title: $localize`:@@settings.sync.auto.title:Automatic sync`,
        items: [
          toggle(
            "auto-sync",
            $localize`:@@settings.sync.auto.label:Sync automatically`,
            s.autoSync,
            $localize`:@@settings.sync.auto.description:Commit and sync the vault on a timer.`,
            ["git", "pull", "push"],
          ),
          {
            kind: "number",
            id: "auto-sync-minutes",
            label: $localize`:@@settings.sync.minutes.label:Sync every (minutes)`,
            keywords: ["interval", "timer", "git", "sync"],
            min: 1,
            max: 1440,
            disabled: () => !s.autoSync(),
            get: () => s.autoSyncMinutes(),
            set: finite((v) => s.autoSyncMinutes.set(clampMinutes(v))),
          },
          {
            kind: "number",
            id: "git-size-limit-mb",
            label: $localize`:@@settings.sync.sizeLimit.label:Warn when the repository exceeds (MB)`,
            description: $localize`:@@settings.sync.sizeLimit.description:The Git view shows a hint with the largest attachments when the .git directory passes this size.`,
            keywords: ["git", "size", "large", "attachments", "repository"],
            min: 1,
            get: () => s.gitSizeLimitMb(),
            set: finite((v) => s.gitSizeLimitMb.set(sanitizeGitSizeLimit(v))),
          },
          toggle(
            "auto-sync-focus",
            $localize`:@@settings.sync.focus.label:Sync when the window gets focus`,
            s.autoSyncOnFocus,
            undefined,
            ["git"],
          ),
          toggle(
            "auto-sync-quit",
            $localize`:@@settings.sync.quit.label:Sync when quitting`,
            s.autoSyncOnQuit,
            undefined,
            ["git"],
          ),
        ],
      },
      {
        id: "review",
        title: $localize`:@@settings.sync.review.title:Review`,
        items: [
          text(
            "review-branch-prefix",
            $localize`:@@settings.sync.review.prefix.label:Review branch prefix`,
            s.reviewBranchPrefix,
            $localize`:@@settings.sync.review.prefix.description:Branches with this prefix that are ahead of the working branch wait for review. Empty turns the review off.`,
            "claude/",
          ),
        ],
      },
    ],
  };

  const terminalPage = terminal
    ? [
        page("terminal", "sync-tools", $localize`:@@settings.terminal.page:Terminal`, 20, () => [
          {
            kind: "toggle",
            id: "terminal-enabled",
            label: $localize`:@@settings.terminal.enabled.label:Enable terminal`,
            description: $localize`:@@settings.terminal.enabled.description:A shell in the vault under the note (command “Toggle terminal”). It runs commands with your rights, so it is off until you confirm.`,
            keywords: ["shell", "console", "command line", "pty", "agent", "claude"],
            get: () => s.terminalEnabled(),
            set: (v: boolean) => void terminal.setEnabled(v),
          },
          {
            kind: "select",
            id: "terminal-open-with",
            label: $localize`:@@settings.terminal.openWith.label:Open the terminal with`,
            description: $localize`:@@settings.terminal.openWith.description:What the first tab runs when the panel is shown without a tab: the main agent, or the shell.`,
            keywords: ["agent", "shell", "first tab", "claude", "copilot"],
            options: [
              {
                value: "agent",
                label: $localize`:@@settings.terminal.openWith.agent:Main agent`,
              },
              { value: "shell", label: $localize`:@@settings.terminal.openWith.shell:Shell` },
            ],
            get: () => s.terminalOpenWith(),
            set: (v: string) => s.terminalOpenWith.set(v === "shell" ? "shell" : "agent"),
          },
          {
            kind: "select",
            id: "terminal-main-agent",
            label: $localize`:@@settings.terminal.mainAgent.label:Main agent`,
            description: $localize`:@@settings.terminal.mainAgent.description:The agent of the first tab of the terminal panel and of the agent button in its toolbar; the other agents are in the menu of the button. While its CLI is not installed, the first tab runs the first installed agent. An agent that is not installed can still be chosen.`,
            keywords: ["agent", "claude", "copilot", "toolbar"],
            options: TERMINAL_PRESETS.map((p) => {
              const installed = terminal.installed?.() ?? null;
              return {
                value: p.id,
                label:
                  installed === null || installed.has(p.id)
                    ? p.title
                    : $localize`:@@settings.terminal.mainAgent.missing:${p.title}:agent: (not installed)`,
              };
            }),
            get: () => s.terminalMainAgent(),
            set: (v: string) => s.terminalMainAgent.set(sanitizeMainAgent(v)),
          },
        ]),
      ]
    : [];

  const scriptsPage: HxSettingsPage[] = src.scripts
    ? [
        {
          id: "agent-scripts",
          group: "sync-tools",
          title: $localize`:@@settings.scripts.page:Agent scripts`,
          order: 30,
          sections: () => [
            {
              id: "folder-triggers",
              title: $localize`:@@settings.scripts.triggers.label:Folder triggers`,
              items: [
                toggle(
                  "script-triggers-enabled",
                  $localize`:@@settings.scripts.triggers.label:Folder triggers`,
                  s.scriptTriggersEnabled,
                  $localize`:@@settings.scripts.triggers.description:Trusted scripts with a \`watch\` trigger run when files arrive in their folder. Off: no script runs without your action.`,
                  ["agent", "script", "watch", "trigger", "automatic"],
                ),
                {
                  kind: "number",
                  id: "script-trigger-runs-per-day",
                  label: $localize`:@@settings.scripts.runs.label:Triggered runs per script per day`,
                  description: $localize`:@@settings.scripts.runs.description:1 to 96 runs in 24 hours. Files over the limit are listed and wait.`,
                  keywords: ["agent", "script", "watch", "trigger", "limit"],
                  min: RUNS_PER_DAY_MIN,
                  max: RUNS_PER_DAY_MAX,
                  disabled: () => !s.scriptTriggersEnabled(),
                  get: () => s.scriptTriggerRunsPerDay(),
                  set: finite((v) => s.scriptTriggerRunsPerDay.set(sanitizeRunsPerDay(v))),
                },
              ],
            },
          ],
        },
      ]
    : [];

  const languageLabels: Record<(typeof LANGUAGE_SETTINGS)[number], string> = {
    system: $localize`:@@settings.language.system:System`,
    en: "English",
    de: "Deutsch",
  };
  const language = page(
    "language",
    HX_SETTINGS_GROUP_GENERAL,
    $localize`:@@settings.language.page:Language`,
    5,
    () => [
      {
        kind: "select",
        id: "language",
        label: $localize`:@@settings.language.label:Language`,
        description: $localize`:@@settings.language.description:The language of the app. System follows the language of the computer.`,
        keywords: ["language", "sprache", "locale", "deutsch", "english", "translation"],
        options: LANGUAGE_SETTINGS.map((v) => ({ value: v, label: languageLabels[v] })),
        get: () => s.language(),
        set: (v: string) => s.language.set(sanitizeLanguageSetting(v)),
      },
      ...(s.language() !== s.startLanguage()
        ? [
            {
              kind: "action" as const,
              id: "language-restart",
              label: $localize`:@@settings.language.restart.label:Applies after a restart`,
              description: $localize`:@@settings.language.restart.description:The language changes when nixe starts again.`,
              keywords: ["language", "restart", "relaunch"],
              buttonLabel: $localize`:@@settings.language.restart.button:Restart now`,
              severity: "primary" as const,
              run: () => src.restart?.(),
            },
          ]
        : []),
    ],
  );

  const about = page(
    "about",
    HX_SETTINGS_GROUP_GENERAL,
    $localize`:@@settings.about.page:About`,
    10,
    () => [
      {
        kind: "readonly",
        id: "version",
        label: $localize`:@@settings.about.version.label:Version`,
        description: $localize`:@@settings.about.version.description:The running version of Nixe.`,
        keywords: ["about", "release", "build"],
        value: () => src.version() || $localize`:@@settings.common.unknown:Unknown`,
      },
      ...(src.logFolder?.()
        ? [
            {
              kind: "readonly" as const,
              id: "log-folder",
              label: $localize`:@@settings.about.logFolder.label:Log folder`,
              description: $localize`:@@settings.about.logFolder.description:Where nixe.log is. Help → Reveal Log Folder opens it.`,
              keywords: ["log", "about", "bug report", "debug"],
              value: () => src.logFolder?.() ?? "",
            },
          ]
        : []),
      {
        kind: "select",
        id: "log-level",
        label: $localize`:@@settings.about.logLevel.label:Log level`,
        description: $localize`:@@settings.about.logLevel.description:How much nixe.log records. It applies at once. The environment variable NIXE_LOG, when set, wins.`,
        keywords: ["log", "debug", "verbose", "errors", "warn", "info"],
        options: LOG_LEVELS.map((v) => ({ value: v, label: v })),
        get: () => s.logLevel(),
        set: (v: string) => s.logLevel.set(sanitizeLogLevel(v)),
      },
    ],
  );

  return {
    groups: settingsGroups(),
    pages: [
      panels,
      shortcuts,
      editor,
      exportPage,
      files,
      vault,
      capture,
      ...locations,
      ...pluginsPage,
      sync,
      ...terminalPage,
      ...scriptsPage,
      language,
      about,
    ],
    appearanceSections,
  };
}
