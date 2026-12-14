// @vitest-environment jsdom
import "@angular/compiler";
import type { TemplateRef } from "@angular/core";
import { signal } from "@angular/core";
import { clearTranslations, loadTranslations } from "@angular/localize";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ask = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask }));

import { AppearanceService } from "../appearance/appearance.service";
import { CommandRegistry } from "../commands/command-registry";
import { LogActionsService } from "../log/log-actions.service";
import { backend } from "../file/backend";
import { HX_SETTINGS_PAGE_UPDATES, provideHxAppInfo } from "@gravionlabs/helix-app";
import type { HxSettingItem } from "@gravionlabs/helix-app";
import { HxSettingsRegistry, hxFilterSettings, provideHxSettings } from "@gravionlabs/helix-app";
import { provideHxTheme } from "@gravionlabs/helix-ui";
import { WorkspaceService } from "../workspace/workspace.service";
import type { CustomSettingRow, SectionSources } from "./builtin-sections";
import { builtinSettings, parseList } from "./builtin-sections";
import { LocationsService } from "./locations.service";
import type { ToolbarSetting } from "./setting-rows";
import { SettingsPageService } from "./settings-page.service";
import { FolderRolesService } from "../workspace/folder-roles.service";
import type { PluginEntry } from "../plugins/plugin-discovery";
import { PluginFailures } from "../plugins/plugin-failures";
import { PluginState } from "../plugins/plugin-state";
import { SkillsService } from "../skills/skills.service";
import type { SkillAgentInfo } from "../file/backend";
import { VaultSkillsService } from "../workspace/vault-skills.service";
import type { LocationsSetting } from "./setting-rows";
import { HX_SETTINGS_OPTIONS, SettingsService } from "./settings.service";

const template = (name: string) => ({ name }) as unknown as TemplateRef<unknown>;
const ROWS = {
  shortcut: template("shortcut"),
  token: template("token"),
  locations: template("locations"),
  toolbar: template("toolbar"),
};

const agent = (
  id: string,
  label: string,
  available: boolean,
  skillPrefix: string,
): SkillAgentInfo => ({ id, label, program: id, installHint: "", skillPrefix, available });

describe("settings page", () => {
  const vaultRoot = signal<string | null>(null);
  const obsidian = vi.spyOn(backend, "obsidianSettings");
  let page: SettingsPageService;
  let settings: SettingsService;

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    vaultRoot.set(null);
    obsidian.mockReset();
    ask.mockReset();
    window.matchMedia = (() => ({
      matches: false,
      addEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    localStorage.clear();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: { vaultRoot, inboxRole: signal(null) } },
        provideHxAppInfo({ version: "1.4.0" }),
        provideHxTheme({ storageKey: null }),
        provideHxSettings(HX_SETTINGS_OPTIONS),
      ],
    });
    settings = TestBed.inject(SettingsService);
    TestBed.inject(CommandRegistry).register({
      id: "x",
      title: "Do x",
      shortcut: "Mod+,",
      run: () => undefined,
    });
    TestBed.inject(CommandRegistry).register({ id: "a", title: "Do a", run: () => undefined });
    page = TestBed.inject(SettingsPageService);
    page.useRows(ROWS);
  });

  const registry = () => TestBed.inject(HxSettingsRegistry);
  const pages = () =>
    registry()
      .groups()
      .flatMap((g) => g.pages);
  /** The items of a page, in all its sections. */
  const items = (id: string) =>
    pages()
      .find((p) => p.id === id)!
      .sections()
      .flatMap((s) => s.items);
  const item = (id: string): HxSettingItem =>
    pages()
      .flatMap((p) => p.sections().flatMap((s) => s.items))
      .find((i) => i.id === id)!;
  /** `set` of a value item, whatever its kind. */
  const set = (id: string, value: unknown) =>
    (item(id) as unknown as { set(v: unknown): void }).set(value);
  /** The ids of the items that the search finds. */
  const found = (query: string) =>
    hxFilterSettings(registry().groups(), query).flatMap((g) =>
      g.pages.flatMap((p) => p.sections().flatMap((s) => s.items.map((i) => i.id))),
    );

  it("registers the groups in order with their pages (#730)", () => {
    expect(
      registry()
        .groups()
        .map((g) => [g.title, g.pages.map((p) => p.id)]),
    ).toEqual([
      ["Appearance & Behavior", ["appearance", "panels", "shortcuts"]],
      ["Editor", ["editor", "export"]],
      ["Vault", ["files", "vault", "capture", "locations", "plugins"]],
      ["Sync & Tools", ["sync", "terminal", "agent-scripts"]],
      ["General", ["language", "about"]],
    ]);
  });

  it("offers the language with System, English and Deutsch, default System (#328)", () => {
    const language = item("language") as unknown as {
      kind: string;
      options: { value: string; label: string }[];
      get(): string;
    };
    expect(language.kind).toBe("select");
    expect(language.options).toEqual([
      { value: "system", label: "System" },
      { value: "en", label: "English" },
      { value: "de", label: "Deutsch" },
    ]);
    expect(language.get()).toBe("system");
    set("language", "de");
    expect(settings.language()).toBe("de");
    set("language", "xx");
    expect(settings.language()).toBe("system");
  });

  it("shows Applies after a restart with Restart now once the language differs from the started one (#328)", () => {
    expect(items("language").map((i) => i.id)).toEqual(["language"]);
    set("language", "de");
    const restart = items("language").find((i) => i.id === "language-restart") as unknown as {
      label: string;
      buttonLabel: string;
    };
    expect(restart.label).toBe("Applies after a restart");
    expect(restart.buttonLabel).toBe("Restart now");
    set("language", "system");
    expect(items("language").map((i) => i.id)).toEqual(["language"]);
  });

  it("marked texts show their translation once it is loaded: the path end to end (#328)", () => {
    expect(item("language").label).toBe("Language");
    loadTranslations({ "settings.language.label": "Sprache" });
    try {
      const translated = builtinSettings(
        { settings, obsidian: () => null, commands: () => [], version: () => "" },
        () => ROWS,
      );
      const labels = translated.pages
        .flatMap((p) => p.sections())
        .flatMap((sec) => sec.items.map((i) => i.label));
      expect(labels).toContain("Sprache");
    } finally {
      clearTranslations();
    }
  });

  it("adds Notes and Themes and snippets to the helix Appearance page, without an own color mode (#730)", () => {
    const appearance = pages().find((p) => p.id === "appearance")!;
    expect(appearance.sections().map((s) => s.title)).toEqual([
      "Theme",
      "Fonts",
      "Notes",
      "Themes and snippets",
      "Toolbar",
    ]);
    expect(
      appearance
        .sections()
        .find((s) => s.title === "Notes")!
        .items.map((i) => i.id),
    ).toEqual(["zoom", "font-text", "text-size", "limit-reading-width", "font-mono"]);
    const theme = appearance.sections()[0].items.find((i) => i.id === "theme")!;
    expect(theme.kind).toBe("segmented");
    if (theme.kind !== "segmented") throw new Error("segmented expected");
    void theme.set("dark");
    expect(settings.themeMode()).toBe("dark");
    expect(found("color mode")).toEqual(["theme"]);
  });

  it("puts the panels and the file tree on Panels and the old Appearance rows on Editor (#730)", () => {
    expect(items("panels").map((i) => i.id)).toEqual([
      "sidebar",
      "tree-git-status",
      "tree-hidden",
      "tree-show-all",
      "backlinks",
      "outline",
      "formatting-toolbox",
    ]);
    expect(items("editor").map((i) => i.id)).toEqual([
      "math",
      "wrap-code",
      "preview-tabs",
      "link-preview",
      "default-view",
      "properties-display",
    ]);
    expect(items("about").map((i) => i.id)).toEqual(["version", "log-level"]);
  });

  it("opens the Sync page with select and maps the old id general to About (#730)", () => {
    expect(page.page()).toBe("appearance");
    page.select("sync");
    expect(page.page()).toBe("sync");
    expect(registry().resolve("general")?.id).toBe("about");
  });

  it("applies the same sanitizers as before (#730)", () => {
    set("zoom", 1000);
    expect(settings.zoom()).toBe(300);
    set("zoom", 12.6);
    expect(settings.zoom()).toBe(50);
    set("zoom", 125.4);
    expect(settings.zoom()).toBe(125);
    set("zoom", Number.NaN);
    expect(settings.zoom()).toBe(125);
    set("accent-color", " #ABC ");
    expect(settings.accentColor()).toBe("#aabbcc");
    set("accent-color", "red");
    expect(settings.accentColor()).toBe("");
    set("font-text", " Inter ");
    expect(settings.fontText()).toBe("Inter");
    set("font-mono", "a;b");
    expect(settings.fontMono()).toBe("");
    set("text-size", 40);
    expect(settings.textSize()).toBe(24);
    set("log-level", "trace");
    expect(settings.logLevel()).toBe("info");
    set("export-page-size", "letter");
    expect(settings.exportPageSize()).toBe("Letter");
    set("export-page-size", "B5");
    expect(settings.exportPageSize()).toBe("A4");
    set("auto-sync-minutes", 0);
    expect(settings.autoSyncMinutes()).toBe(1);
    set("auto-sync-minutes", 5000);
    expect(settings.autoSyncMinutes()).toBe(1440);
    set("health-exclude", " Templates, ,Archive ");
    expect(settings.healthExclude()).toEqual(["Templates", "Archive"]);
    expect((item("health-exclude") as { get(): string }).get()).toBe("Templates, Archive");
    set("template-folder", "  T  ");
    expect(settings.templateFolder()).toBe("T");
  });

  it("splits Sync into GitHub, Automatic sync and Review; the interval is off while auto sync is (#730)", () => {
    const sync = pages().find((p) => p.id === "sync")!;
    expect(sync.sections().map((s) => [s.title, s.items.map((i) => i.id)])).toEqual([
      [
        "GitHub",
        [
          "git-token",
          "git-enterprise-host",
          "git-enterprise-client-id",
          "git-author-name",
          "git-author-email",
        ],
      ],
      [
        "Automatic sync",
        [
          "auto-sync",
          "auto-sync-minutes",
          "git-size-limit-mb",
          "auto-sync-focus",
          "auto-sync-quit",
        ],
      ],
      ["Review", ["review-branch-prefix"]],
    ]);
    const minutes = item("auto-sync-minutes");
    settings.autoSync.set(false);
    expect(minutes.disabled?.()).toBe(true);
    settings.autoSync.set(true);
    expect(minutes.disabled?.()).toBe(false);
  });

  it("finds a shortcut by its command title, the token by keychain and a location by its name (#730)", async () => {
    expect(found("Do x")).toContain("shortcut-x");
    expect(found("keychain")).toEqual(["git-token"]);
    const locations = TestBed.inject(LocationsService);
    vi.spyOn(backend, "locationsSet").mockResolvedValue({ variables: { Papers: "/p" } });
    await locations.save("Papers", "/p");
    expect(found("papers")).toEqual(["location-variables"]);
  });

  it("has a Toolbar section on Appearance, found by toolbar and button (#1213)", () => {
    const section = pages()
      .find((p) => p.id === "appearance")!
      .sections()
      .find((s) => s.title === "Toolbar")!;
    expect(section.items).toMatchObject([
      { id: "toolbar-buttons", kind: "custom", template: ROWS.toolbar },
    ]);
    expect(found("toolbar")).toContain("toolbar-buttons");
    expect(found("button")).toContain("toolbar-buttons");
  });

  it("hands the toolbar row the setting and the commands, and resets it (#1213)", () => {
    const row = (item("toolbar-buttons") as unknown as CustomSettingRow<ToolbarSetting>).row;
    expect(row.commands().map((c) => c.id)).toContain("x");
    row.set(["x"]);
    expect(settings.toolbarCommands()).toEqual(["x"]);
    expect(row.ids()).toEqual(["x"]);
    row.reset();
    expect(settings.toolbarCommands()).toEqual([
      "new-note",
      "daily-note",
      "bookmark-note",
      "toggle-terminal",
    ]);
  });

  it("leaves the custom rows out until the host hands over their templates (#730)", () => {
    expect(item("git-token")).toMatchObject({ kind: "custom", template: ROWS.token });
    const back = page.useRows({ ...ROWS });
    back();
    expect(items("shortcuts").map((i) => i.kind)).not.toContain("custom");
    expect(item("git-token")).toBeUndefined();
    expect(item("toolbar-buttons")).toBeUndefined();
    expect(items("locations")).toEqual([]);
  });

  it("lists the folder roles in the Vault section and marks a missing folder", () => {
    expect(items("vault").map((i) => i.id)).toEqual(["folder-roles-none"]);
    const roles = TestBed.inject(FolderRolesService);
    vi.spyOn(roles, "roles").mockReturnValue([
      { role: "inbox", path: "In", description: null, missing: false },
      { role: "exams", path: "Ex", description: "all exams", missing: true },
    ]);
    const rows = items("vault");
    expect(rows.map((i) => i.label)).toEqual(["inbox", "exams"]);
    const value = (i: HxSettingItem) => (i.kind === "readonly" ? i.value() : "");
    expect(value(rows[0])).toBe("In");
    expect(value(rows[1])).toBe("Ex (missing)");
    expect(rows[1].kind === "readonly" && rows[1].source?.()).toBe(".nixe/config.json");
    expect(rows[1].description).toContain("all exams");
    expect(rows[1].description).toContain("missing");
  });

  it('offers "Shrink photos and scans in the inbox" for the open vault and writes inbox.convert (#949)', async () => {
    expect(item("inbox-convert")).toBeUndefined();
    const roles = TestBed.inject(FolderRolesService);
    // The file of the vault: the reload after the vault opens reads what the switch wrote.
    let stored = true;
    const layout = () => ({ language: null, folders: {}, files: {}, inboxConvert: stored });
    vi.spyOn(backend, "vaultLayout").mockImplementation(async () => layout());
    vaultRoot.set("/v");
    TestBed.tick();
    await roles.reload();
    const toggle = item("inbox-convert");
    expect(toggle).toMatchObject({ kind: "toggle", label: "Shrink photos and scans in the inbox" });
    expect(toggle.kind === "toggle" && toggle.get()).toBe(true);
    const write = vi.spyOn(backend, "setInboxConvert").mockImplementation(async (on) => {
      stored = on;
      return layout();
    });
    set("inbox-convert", false);
    await vi.waitFor(() => expect(roles.inboxConvert()).toBe(false));
    expect(write).toHaveBeenCalledWith(false);
    expect(toggle.kind === "toggle" && toggle.get()).toBe(false);
    write.mockRejectedValue("not a valid JSON object");
    set("inbox-convert", true);
    await Promise.resolve();
    expect(roles.inboxConvert()).toBe(false);
    expect(found("shrink")).toEqual(["inbox-convert"]);
  });

  it('shows the button "Update vault skills" in the Vault section only with a skills-lock.json (#445)', () => {
    expect(items("vault").some((i) => i.kind === "action")).toBe(false);
    const skills = TestBed.inject(VaultSkillsService);
    skills.available.set(true);
    const update = vi.spyOn(skills, "update").mockResolvedValue();
    const button = items("vault").find((i) => i.kind === "action");
    expect(button).toMatchObject({ id: "vault-skills-update", buttonLabel: "Update vault skills" });
    if (button?.kind === "action") void button.run();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("lists the agents for skills on the Vault page and stores the choice (#1122)", () => {
    expect(items("vault").some((i) => i.id === "skill-agent")).toBe(false);
    TestBed.inject(SkillsService).agents.set([
      agent("claude", "Claude Code", true, "/"),
      agent("codex", "Codex CLI", false, "$"),
    ]);
    const row = item("skill-agent");
    if (row.kind !== "select") throw new Error("a select");
    expect(row.label).toBe("Agent for skills");
    expect(row.options.map((o) => o.label)).toEqual(["Claude Code", "Codex CLI (not installed)"]);
    expect(row.get()).toBe("claude");
    set("skill-agent", "codex");
    expect(settings.skillAgent()).toBe("codex");
    set("skill-agent", "x y");
    expect(settings.skillAgent()).toBe("claude");
  });

  it("finds the Locations section by its title, a variable name or a folder (#495)", async () => {
    const locations = TestBed.inject(LocationsService);
    vi.spyOn(backend, "locationsSet").mockResolvedValue({
      variables: { Books: "D:\\Cloud\\Bücher" },
    });
    await locations.save("Books", "D:\\Cloud\\Bücher");
    // "variable" is in the description of the log level too.
    expect(found("variable")).toContain("location-variables");
    for (const query of ["books", "Bücher", "onedrive"]) {
      expect(found(query), query).toEqual(["location-variables"]);
    }
    // A page whose title matches keeps all its items.
    expect(found("locations")).toContain("location-variables");
    expect(found("zzz")).toEqual([]);
    page.select("locations");
    expect(registry().resolve(page.page())?.id).toBe("locations");
  });

  it("hands the item the variables and the reserved names (#495)", async () => {
    const row = (item("location-variables") as CustomSettingRow<LocationsSetting>).row;
    expect(row.reserved).toEqual(["Home", "Documents", "OneDrive", "iCloud"]);
    vi.spyOn(backend, "locationsList").mockResolvedValue({ variables: { Books: "/b" } });
    await page.loadLocations();
    expect(row.variables()).toEqual([{ name: "Books", path: "/b" }]);
  });

  it("has no update notice in the settings, so About on iOS shows the version only (#1407)", () => {
    const pages = registry()
      .groups()
      .flatMap((g) => g.pages.map((p) => p.id));
    expect(pages).not.toContain(HX_SETTINGS_PAGE_UPDATES);
    expect(items("about").map((i) => i.id)).not.toContain("update");
    expect(items("about")[0].id).toBe("version");
  });

  it("shows the running version read-only on About", () => {
    const version = item("version");
    if (version.kind !== "readonly") throw new Error("readonly expected");
    expect(version.value()).toBe("1.4.0");
  });

  it("changes apply to the settings at once", () => {
    const math = item("math");
    if (math.kind !== "toggle") throw new Error("toggle expected");
    void math.set(false);
    expect(settings.math()).toBe(false);
    expect(math.get()).toBe(false);
  });

  it("lists the themes, switches a theme and each snippet, and sets accent and fonts (#114)", async () => {
    const appearance = TestBed.inject(AppearanceService);
    appearance.themes.set([{ name: "sepia", modified: 1, css: "" }]);
    appearance.snippets.set([
      { name: "wide", modified: 1, css: "" },
      { name: "round", modified: 1, css: "" },
    ]);
    const theme = item("theme-file");
    if (theme.kind !== "select") throw new Error("select expected");
    expect(theme.options.map((o) => o.value)).toEqual(["", "sepia"]);
    void theme.set("sepia");
    expect(settings.appearanceTheme()).toBe("sepia");

    const wide = item("snippet-wide");
    if (wide.kind !== "toggle") throw new Error("toggle expected");
    void wide.set(true);
    (item("snippet-round") as { set(v: boolean): void }).set(true);
    void wide.set(false);
    expect(settings.snippets()).toEqual(["round"]);
    expect(wide.get()).toBe(false);

    (item("accent-color") as { set(v: string): void }).set("#ABCDEF");
    (item("font-text") as { set(v: string): void }).set("Inter");
    (item("font-mono") as { set(v: string): void }).set("a;b");
    (item("text-size") as { set(v: number): void }).set(40);
    expect(settings.textSize()).toBe(24);
    (item("text-size") as { set(v: number): void }).set(16);
    expect(settings.textSize()).toBe(16);
    expect([settings.accentColor(), settings.fontText(), settings.fontMono()]).toEqual([
      "#abcdef",
      "Inter",
      "",
    ]);
  });

  it("shows the Obsidian settings read-only with their source", async () => {
    vaultRoot.set("/v");
    obsidian.mockResolvedValue([
      {
        id: "template-folder",
        label: "Template folder",
        value: "T",
        source: ".obsidian/templates.json",
      },
      {
        id: "daily-folder",
        label: "Daily notes folder",
        value: null,
        source: ".obsidian/daily-notes.json",
      },
    ]);
    await page.open();
    const files = items("files");
    const tpl = files.find((i) => i.id === "obsidian-template-folder")!;
    const daily = files.find((i) => i.id === "obsidian-daily-folder")!;
    if (tpl.kind !== "readonly" || daily.kind !== "readonly") throw new Error("readonly expected");
    expect(tpl.value()).toBe("T");
    expect(tpl.source?.()).toBe(".obsidian/templates.json");
    expect(daily.value()).toBe("Not set");
  });

  it("shows `.nixe/config.json` as the source where it sets a value", async () => {
    vaultRoot.set("/v");
    obsidian.mockResolvedValue([
      {
        id: "template-folder",
        label: "Template folder",
        value: "Vorlagen",
        source: ".nixe/config.json",
      },
      {
        id: "daily-format",
        label: "Daily notes date format",
        value: "YYYY-MM-DD",
        source: ".obsidian/daily-notes.json",
      },
    ]);
    await page.open();
    const files = items("files");
    const tpl = files.find((i) => i.id === "obsidian-template-folder")!;
    const format = files.find((i) => i.id === "obsidian-daily-format")!;
    if (tpl.kind !== "readonly" || format.kind !== "readonly") throw new Error("readonly expected");
    expect(tpl.source?.()).toBe(".nixe/config.json");
    expect(tpl.description).toContain(".nixe/config.json");
    expect(format.source?.()).toBe(".obsidian/daily-notes.json");
    expect(format.description).toContain(".obsidian/");
    const own = files.find((i) => i.id === "template-folder")!;
    expect(own.description).toContain(".nixe/config.json");
  });

  it("says that a vault is needed when none is open", async () => {
    await page.open();
    expect(obsidian).not.toHaveBeenCalled();
    const item = items("files")[0];
    expect(item.id).toBe("obsidian-none");
  });

  it("searches all pages with hxFilterSettings (#730)", () => {
    expect(found("dark")).toEqual(["theme", "export-dark"]);
    expect(found("token")).toContain("git-token");
    expect(found("author")).toEqual(["git-author-name", "git-author-email"]);
    expect(found("interval")).toEqual(["auto-sync-minutes"]);
    expect(found("focus")).toEqual(["auto-sync-focus"]);
    expect(found("zzz")).toEqual([]);
  });

  it("lists every command on the Shortcuts page, with or without a shortcut", () => {
    const rows = items("shortcuts").filter((i) => i.kind === "custom") as CustomSettingRow<{
      commandId: string;
    }>[];
    expect(rows.map((i) => [i.label, i.kind, i.row.commandId])).toEqual(
      [
        ["Close terminal tab", "close-terminal-tab"],
        ["Do a", "a"],
        ["Do x", "x"],
        ["New terminal tab", "new-terminal-tab"],
        ["Open Claude in the vault", "open-claude-in-vault"],
        ["Open Copilot in the vault", "open-copilot-in-vault"],
        ["Run skill…", "run-skill"],
        ["Toggle terminal", "toggle-terminal"],
        ["Update vault skills", "update-vault-skills"],
      ].map(([label, id]) => [label, "custom", id]),
    );
    expect(rows[0].template).toBe(ROWS.shortcut);
  });

  it("leaves the commands of the saved searches off the Shortcuts page (#1223)", () => {
    TestBed.inject(CommandRegistry).register({
      id: "saved-search:Open work",
      group: "Navigate",
      title: "Search: Open work",
      run: () => undefined,
    });
    const ids = items("shortcuts").map((i) => i.id);
    expect(ids).toContain("shortcut-a");
    expect(ids).not.toContain("shortcut-saved-search:Open work");
  });

  it("lists the fixed keys of the Links view below the commands", () => {
    const keys = items("shortcuts").filter((i) => i.kind === "readonly");
    expect(keys.map((i) => [i.id, (i as { value: () => string }).value()])).toEqual([
      ["key-links-paste", "Ctrl/Cmd+V"],
      ["key-links-select", "← → ↑ ↓"],
      ["key-links-select-more", "Ctrl/Cmd+click, Shift+click, Shift+arrows"],
      ["key-links-select-all", "Ctrl/Cmd+A"],
      ["key-links-select-one", "Escape"],
      ["key-links-open", "Enter"],
      ["key-links-delete", "Delete"],
      ["key-links-rename", "F2"],
      ["key-links-read", "R"],
      ["key-links-pin", "P"],
      ["key-links-move", "M"],
      ["key-links-edit", "E"],
      ["key-links-copy", "C"],
      ["key-links-original", "O"],
      ["key-links-search", "/"],
      ["key-links-new", "N"],
    ]);
  });

  it("offers the four log levels in General and changes the setting", () => {
    const level = item("log-level");
    if (level.kind !== "select") throw new Error("select expected");
    expect(level.options.map((o) => o.value)).toEqual(["error", "warn", "info", "debug"]);
    expect(level.get()).toBe("info");
    void level.set("debug");
    expect(settings.logLevel()).toBe("debug");
    void level.set("trace");
    expect(settings.logLevel()).toBe("info");
  });

  it("names the log folder in General once it is known", async () => {
    expect(item("log-folder")).toBeUndefined();
    const logs = TestBed.inject(LogActionsService);
    logs.folder.set("/home/me/.local/share/dev.nixe.app/logs");
    const folder = item("log-folder");
    if (folder.kind !== "readonly") throw new Error("readonly expected");
    expect(items("about").map((i) => i.id)).toEqual(["version", "log-folder", "log-level"]);
    expect(folder.value()).toBe("/home/me/.local/share/dev.nixe.app/logs");
  });

  it("has the folder triggers on by default and clamps the runs per day to 1 to 96 (#794)", () => {
    expect(items("agent-scripts").map((i) => i.id)).toEqual([
      "script-triggers-enabled",
      "script-trigger-runs-per-day",
    ]);
    expect(settings.scriptTriggersEnabled()).toBe(true);
    expect(settings.scriptTriggerRunsPerDay()).toBe(24);
    set("script-triggers-enabled", false);
    expect(settings.scriptTriggersEnabled()).toBe(false);
    for (const [typed, saved] of [
      [0, 1],
      [500, 96],
      [12.6, 13],
      [Number.NaN, 13],
    ]) {
      set("script-trigger-runs-per-day", typed);
      expect(settings.scriptTriggerRunsPerDay(), String(typed)).toBe(saved);
    }
  });

  it("has the terminal off by default and asks before it turns on", async () => {
    ask.mockResolvedValue(true);
    const enabled = item("terminal-enabled");
    if (enabled.kind !== "toggle") throw new Error("toggle expected");
    expect(enabled.get()).toBe(false);
    void enabled.set(true);
    await vi.waitFor(() => expect(settings.terminalEnabled()).toBe(true));
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("marks a main agent that is not installed and keeps it selectable (#1361)", () => {
    const installed = signal<ReadonlySet<string> | null>(null);
    const mainAgent = () => {
      const found = builtinSettings(
        {
          settings,
          obsidian: () => null,
          commands: () => [],
          version: () => "",
          terminal: { setEnabled: async () => true, installed },
        },
        () => ROWS,
      )
        .pages.find((p) => p.id === "terminal")!
        .sections()[0]
        .items.find((i) => i.id === "terminal-main-agent")!;
      if (found.kind !== "select") throw new Error("select expected");
      return found;
    };
    // Not checked yet: no mark.
    expect(mainAgent().options.map((o) => o.label)).toEqual(["Claude", "Copilot"]);
    installed.set(new Set(["claude"]));
    expect(mainAgent().options.map((o) => o.label)).toEqual(["Claude", "Copilot (not installed)"]);
    void mainAgent().set("copilot");
    expect(settings.terminalMainAgent()).toBe("copilot");
  });

  it("opens the terminal with the main agent by default, or with the shell", () => {
    const openWith = item("terminal-open-with");
    if (openWith.kind !== "select") throw new Error("select expected");
    expect(openWith.get()).toBe("agent");
    expect(openWith.options.map((o) => o.value)).toEqual(["agent", "shell"]);
    void openWith.set("shell");
    expect(settings.terminalOpenWith()).toBe("shell");
    void openWith.set("bogus");
    expect(settings.terminalOpenWith()).toBe("agent");
  });

  it("keeps the terminal off when the confirmation is declined", async () => {
    ask.mockResolvedValue(false);
    const enabled = item("terminal-enabled");
    if (enabled.kind !== "toggle") throw new Error("toggle expected");
    void enabled.set(true);
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(settings.terminalEnabled()).toBe(false);
  });

  it("lists the plugins, an invalid one with its error and not to be enabled (#910)", () => {
    const setEnabled = vi.fn(async () => undefined);
    const error = signal<string | null>(null);
    const failure = vi.fn((_id: string): string | null => null);
    const list = signal<PluginEntry[]>([]);
    const section = () =>
      builtinSettings(
        {
          settings,
          obsidian: () => null,
          commands: () => [],
          version: () => "",
          plugins: { list, error, failure, setEnabled },
        },
        () => ROWS,
      )
        .pages.find((p) => p.id === "plugins")!
        .sections()[0];
    expect(section().items.map((i) => i.id)).toEqual(["plugins-none"]);

    list.set([
      { id: "broken", name: "broken", version: "", error: "No manifest", enabled: false },
      { id: "demo", name: "Demo", version: "1.0.0", error: null, enabled: false },
    ]);
    const [broken, demo] = section().items;
    if (broken.kind !== "toggle" || demo.kind !== "toggle") throw new Error("toggle expected");
    expect([broken.description, broken.disabled?.(), broken.get()]).toEqual([
      "No manifest",
      true,
      false,
    ]);
    expect([demo.label, demo.description, demo.disabled?.(), demo.get()]).toEqual([
      "Demo",
      "demo 1.0.0",
      false,
      false,
    ]);
    void demo.set(true);
    expect(setEnabled).toHaveBeenCalledWith("demo", true);

    error.set("disk full");
    expect(section().description).toBe("disk full");
  });

  it("shows the error of a plugin that failed and lets it be switched (#911)", async () => {
    vi.spyOn(backend, "pluginsList").mockResolvedValue({
      vault: "/v",
      plugins: [
        {
          id: "demo",
          manifest: JSON.stringify({ id: "demo", name: "Demo", version: "1.0.0" }),
          fault: null,
          enabled: true,
        },
      ],
    });
    vaultRoot.set("/v");
    await TestBed.inject(PluginState).refresh();
    const toggle = () => {
      const demo = item("plugin-demo");
      if (demo.kind !== "toggle") throw new Error("toggle expected");
      return demo;
    };
    const failures = TestBed.inject(PluginFailures);
    failures.set("demo", new Error("boom"));
    expect(toggle().description).toBe("The plugin failed: boom");
    expect(toggle().disabled?.()).toBe(false);
    failures.clear("demo");
    expect(toggle().description).toBe("demo 1.0.0");
  });

  it("has no Terminal page without a terminal (iOS) and no Locations page without locations (#730)", () => {
    const base: SectionSources = {
      settings,
      obsidian: () => null,
      commands: () => [],
      version: () => "",
    };
    const ids = (src: SectionSources) => builtinSettings(src, () => ROWS).pages.map((p) => p.id);
    expect(ids(base)).not.toContain("terminal");
    expect(ids(base)).not.toContain("agent-scripts");
    expect(ids({ ...base, scripts: true })).toContain("agent-scripts");
    expect(ids(base)).not.toContain("locations");
    expect(ids({ ...base, terminal: { setEnabled: async () => true } })).toContain("terminal");
    expect(
      ids({
        ...base,
        locations: {
          variables: () => [],
          save: async () => undefined,
          remove: async () => undefined,
        },
      }),
    ).toContain("locations");
  });

  it("parses comma separated lists", () => {
    expect(parseList(" a, b ,,c ")).toEqual(["a", "b", "c"]);
    expect(parseList("")).toEqual([]);
  });
});
