// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxUpdateService } from "@gravionlabs/helix-app";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { LinkActionsService } from "../../features/links/link-actions.service";
import { LinksViewService } from "../../features/links/links-view.service";
import { BookmarksService } from "../bookmarks/bookmarks.service";
import { SavedSearchCommandsService } from "../index/saved-search-commands.service";
import { SavedSearchesService } from "../index/saved-searches.service";
import { ComposerService } from "../composer/composer.service";
import { DailyService } from "../daily/daily.service";
import { EditorService } from "../editor/editor.service";
import { DocumentService } from "../file/document.service";
import { CloneService } from "../git/clone.service";
import { NewVaultService } from "../workspace/new-vault.service";
import { GitService } from "../git/git.service";
import { NewLinkService } from "../links/new-link.service";
import { LogActionsService } from "../log/log-actions.service";
import { GraphService } from "../graph/graph.service";
import { MindMapService } from "../mind-map/mind-map.service";
import { AppActionsService } from "../shell/app-actions.service";
import { FocusService } from "../shell/focus.service";
import { PanelStateService } from "../shell/panel-state.service";
import { ShellService } from "../shell/shell.service";
import { SettingsPageService } from "../settings/settings-page.service";
import { SettingsService } from "../settings/settings.service";
import { TabsService } from "../tabs/tabs.service";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { VaultUndoService } from "../workspace/vault-undo.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import { AppCommandsService } from "./app-commands.service";
import { CommandRegistry, type Command } from "./command-registry";
import { canonicalBinding } from "./shortcuts-core";
import { fileCommands } from "./file.commands";
import { formatCommands } from "./format.commands";
import { gitCommands } from "./git.commands";
import { noteCommands } from "./note.commands";
import { PaletteService } from "./palette.service";
import { viewCommands } from "./view.commands";
import { windowCommands } from "./window.commands";
import { DEFAULT_TOOLBAR_COMMANDS, TOOLBAR_SEPARATOR } from "../settings/toolbar-core";
import { TOOLBAR_MENU } from "../../features/toolbar/toolbar-commands";

const dialog = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", async (original) => ({
  ...(await original<object>()),
  open: dialog.open,
}));

const STUBBED = [
  GraphService,
  LinkActionsService,
  LinksViewService,
  BookmarksService,
  SavedSearchesService,
  SavedSearchCommandsService,
  ComposerService,
  DailyService,
  EditorService,
  DocumentService,
  CloneService,
  NewVaultService,
  GitService,
  NewLinkService,
  LogActionsService,
  AppActionsService,
  PanelStateService,
  ShellService,
  SettingsPageService,
  SettingsService,
  TabsService,
  VaultOpsService,
  VaultUndoService,
  WorkspaceService,
  WorkspacesService,
  HxUpdateService,
  PaletteService,
];

describe("the commands of the app by topic", () => {
  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    TestBed.resetTestingModule();
    // The commands only capture the services; none of them runs here.
    TestBed.configureTestingModule({
      providers: STUBBED.map((token) => ({ provide: token, useValue: {} })),
    });
    // The terminal service watches its setting from the start.
    TestBed.overrideProvider(SettingsService, { useValue: { terminalEnabled: () => false } });
  });

  const ids = (topic: () => Command[]): string[] =>
    TestBed.runInInjectionContext(topic).map((c) => c.id);

  it("registers the file commands", () => {
    const found = ids(fileCommands);
    expect(found).toEqual(
      expect.arrayContaining([
        "new-note",
        "new-folder",
        "new-base",
        "reveal-active-note",
        "collapse-all-folders",
        "toggle-show-all-files",
        "reload-file-tree",
        "daily-note",
        "daily-previous",
        "daily-next",
        "insert-template",
        "undo-vault-operation",
        "open-settings",
        "open-file",
        "open-folder",
        "photo-to-inbox",
        "check-updates",
        "add-folder-to-workspace",
        "save-workspace",
        "open-recent",
        "new-vault",
        "vault-profiles",
        "clone-vault",
        "reload",
        "vault-health",
        "export-html",
        "export-site",
        "export-pdf",
        "print",
      ]),
    );
    expect(found.filter((id) => id.startsWith("sort-file-tree-")).length).toBeGreaterThan(0);
  });

  it("offers no command with a folder picker on iOS", () => {
    TestBed.overrideProvider(WorkspaceService, {
      useValue: { vaultRoot: () => "/v", root: () => "/v" },
    });
    const commands = TestBed.runInInjectionContext(fileCommands);
    const offered = () =>
      ["open-folder", "new-vault", "add-folder-to-workspace", "export-site"].filter(
        (id) => commands.find((c) => c.id === id)?.when?.() ?? true,
      );
    expect(offered()).toHaveLength(4);
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone)");
    expect(offered()).toEqual([]);
    vi.restoreAllMocks();
  });

  it.each([
    { view: "note", editing: true, opened: "editor" },
    { view: "note", editing: false, opened: "viewer" },
    { view: "pdf", editing: false, opened: "pdf" },
    { view: "pdf", editing: true, opened: "pdf" },
  ])("finds in the $opened on a $view tab, editing: $editing (#1870)", ({ view, editing, opened }) => {
    const found: string[] = [];
    const tab = {
      view: () => view,
      viewer: { openFind: () => found.push("viewer") },
      pdf: () => ({ viewer: () => ({ openFind: () => found.push("pdf") }) }),
    };
    TestBed.overrideProvider(TabsService, { useValue: { activeTab: () => tab } });
    TestBed.overrideProvider(DocumentService, { useValue: { path: () => "/v/a.md" } });
    TestBed.overrideProvider(EditorService, {
      useValue: { editing: () => editing, handle: { find: () => found.push("editor") } },
    });
    const command = TestBed.runInInjectionContext(noteCommands).find((c) => c.id === "find")!;
    expect(command.when?.()).toBe(true);
    void command.run();
    expect(found).toEqual([opened]);
  });

  it("offers no find without a note or a PDF", () => {
    TestBed.overrideProvider(TabsService, {
      useValue: { activeTab: () => ({ view: () => "note" }) },
    });
    TestBed.overrideProvider(DocumentService, { useValue: { path: () => null } });
    const command = TestBed.runInInjectionContext(noteCommands).find((c) => c.id === "find")!;
    expect(command.when?.()).toBe(false);
  });

  it("saves the search, only in a vault, and says when it is empty", () => {
    let vault: string | null = null;
    const askName = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
    const showToast = vi.fn();
    TestBed.overrideProvider(SavedSearchesService, { useValue: { askName } });
    TestBed.overrideProvider(AppActionsService, { useValue: { showToast } });
    TestBed.overrideProvider(WorkspaceService, { useValue: { vaultRoot: () => vault } });
    const command = TestBed.runInInjectionContext(noteCommands).find(
      (c) => c.id === "save-search",
    )!;
    expect(command.when?.()).toBe(false);
    vault = "/v";
    expect(command.when?.()).toBe(true);
    void command.run();
    expect(askName).toHaveBeenCalledOnce();
    expect(showToast).not.toHaveBeenCalled();
    void command.run();
    expect(showToast).toHaveBeenCalledWith("The search is empty.");
  });

  it("opens the Graph tab in local mode (#1231)", async () => {
    const tab = {};
    const openView = vi.fn().mockReturnValue(tab);
    const showLocal = vi.fn();
    TestBed.overrideProvider(TabsService, { useValue: { openView } });
    TestBed.overrideProvider(GraphService, { useValue: { showLocal } });
    TestBed.overrideProvider(AppActionsService, {
      useValue: { run: (action: () => Promise<unknown>) => action() },
    });
    const command = TestBed.runInInjectionContext(noteCommands).find(
      (c) => c.id === "show-local-graph",
    )!;
    await command.run();
    expect(openView).toHaveBeenCalledWith("graph");
    expect(showLocal).toHaveBeenCalledWith(tab);
  });

  it("creates the mind map of the open note, only for a note of the vault (#1234)", async () => {
    let path: string | null = null;
    const openMindMap = vi.fn();
    TestBed.overrideProvider(TabsService, { useValue: { openMindMap } });
    TestBed.overrideProvider(DocumentService, { useValue: { path: () => path } });
    TestBed.overrideProvider(WorkspaceService, { useValue: { vaultRoot: () => "/v" } });
    TestBed.overrideProvider(WorkspacesService, {
      useValue: { searchRoots: () => null, rootName: () => "v" },
    });
    TestBed.overrideProvider(AppActionsService, {
      useValue: { run: (action: () => Promise<unknown>) => action() },
    });
    const command = TestBed.runInInjectionContext(noteCommands).find(
      (c) => c.id === "create-mind-map",
    )!;
    expect(command.when?.()).toBe(false);
    path = "/v/d/a.md";
    expect(command.when?.()).toBe(true);
    await command.run();
    expect(openMindMap).toHaveBeenCalledWith({ note: { root: "/v", path: "d/a.md" } });
  });

  it("asks the active mind map tab to save, only on such a tab (#1235)", async () => {
    let view = "note";
    const tab = { view: () => view };
    TestBed.overrideProvider(TabsService, { useValue: { activeTab: () => tab } });
    const command = TestBed.runInInjectionContext(viewCommands).find(
      (c) => c.id === "save-mind-map",
    )!;
    expect(command.when?.()).toBe(false);
    view = "mind-map";
    expect(command.when?.()).toBe(true);
    await command.run();
    expect(TestBed.inject(MindMapService).saveRequestsOf(tab)()).toBe(1);
  });

  it("registers the note commands", () => {
    expect(ids(noteCommands)).toEqual([
      "quick-switcher",
      "bookmark-note",
      "bookmark-heading",
      "bookmark-search",
      "save-search",
      "show-bookmarks",
      "show-bases",
      "show-tasks",
      "show-links",
      "show-graph",
      "show-local-graph",
      "create-mind-map",
      "extract-selection",
      "extract-heading",
      "merge-into",
      "fold",
      "unfold",
      "fold-all",
      "unfold-all",
      "find",
      "back",
      "forward",
    ]);
  });

  it("binds the daily views to default keys, the webview handles them", () => {
    const commands = TestBed.runInInjectionContext(noteCommands);
    const bound = Object.fromEntries(
      commands
        .filter((c) => ["show-links", "show-bases", "show-bookmarks"].includes(c.id))
        .map((c) => [c.id, [c.shortcut, c.keys]]),
    );
    expect(bound).toEqual({
      "show-links": ["Mod+Alt+L", ["Mod+Alt+L"]],
      "show-bases": ["Mod+Alt+B", ["Mod+Alt+B"]],
      "show-bookmarks": ["Mod+Alt+M", ["Mod+Alt+M"]],
    });
    const base = TestBed.runInInjectionContext(fileCommands).find((c) => c.id === "new-base");
    expect(base?.shortcut).toBeUndefined();
  });

  it("uses no default shortcut twice", () => {
    // The focus commands register themselves in the constructor of FocusService.
    const registry = TestBed.inject(CommandRegistry);
    const before = new Set(registry.all());
    TestBed.inject(FocusService);
    const focus = registry.all().filter((c) => !before.has(c));
    expect(focus.map((c) => c.id)).toContain("filter-file-tree");
    const all = [
      ...[
        fileCommands,
        noteCommands,
        formatCommands,
        viewCommands,
        windowCommands,
        gitCommands,
      ].flatMap((set) => TestBed.runInInjectionContext(set)),
      ...focus,
    ];
    const owners = new Map<string, Set<string>>();
    for (const c of all) {
      for (const k of [c.shortcut, ...(c.keys ?? [])]) {
        if (!k) continue;
        const key = canonicalBinding(k, "linux");
        owners.set(key, (owners.get(key) ?? new Set()).add(c.id));
      }
    }
    expect(owners.size).toBeGreaterThan(0);
    // One line per duplicate: the key and the command ids, so a failure names both.
    const dupes = [...owners]
      .filter(([, ids]) => ids.size > 1)
      .map(([key, ids]) => `${key}: ${[...ids].join(", ")}`);
    expect(dupes).toEqual([]);
    // Print and Toggle reading view keep their keys; the two that lost theirs have none (#1024).
    expect(owners.get("mod+alt+p")).toEqual(new Set(["print"]));
    expect(owners.get("mod+alt+e")).toEqual(new Set(["toggle-reading"]));
    const byId = new Map(all.map((c) => [c.id, c]));
    expect(byId.get("toggle-properties")?.shortcut).toBeUndefined();
    expect(byId.get("filter-file-tree")?.shortcut).not.toMatch(/Alt\+[PE]$/);
  });

  const FORMAT_IDS = [
    "format-bold",
    "format-italic",
    "format-heading-1",
    "format-heading-2",
    "format-heading-3",
    "format-heading-4",
    "format-heading-5",
    "format-heading-6",
    "format-heading-none",
    "format-bullet-list",
    "format-task",
    "format-quote",
    "insert-callout",
    "insert-link",
    "insert-wikilink",
    "insert-attachment",
    "insert-table",
    "insert-code-block",
  ];

  it("registers the formatting commands in the group Edit, without shortcuts", () => {
    const commands = TestBed.runInInjectionContext(formatCommands);
    expect(commands.map((c) => c.id)).toEqual(FORMAT_IDS);
    for (const c of commands) {
      expect(c.group).toBe("Edit");
      expect(c.shortcut).toBeUndefined();
      expect(c.keys).toBeUndefined();
    }
    const registry = TestBed.inject(CommandRegistry);
    TestBed.runInInjectionContext(() => TestBed.inject(AppCommandsService).register());
    expect(registry.all().map((c) => c.id)).toEqual(expect.arrayContaining(FORMAT_IDS));
  });

  it("offers the formatting commands only while the note is edited, and runs the editor", () => {
    let path: string | null = null;
    let editing = false;
    const ran: string[] = [];
    TestBed.overrideProvider(DocumentService, { useValue: { path: () => path } });
    TestBed.overrideProvider(EditorService, {
      useValue: {
        editing: () => editing,
        handle: { format: (action: string) => ran.push(action) },
      },
    });
    const commands = TestBed.runInInjectionContext(formatCommands);
    const offered = () => commands.filter((c) => c.when?.()).length;
    expect(offered()).toBe(0);
    path = "/vault/note.md";
    expect(offered()).toBe(0);
    editing = true;
    expect(offered()).toBe(FORMAT_IDS.length);
    void commands.find((c) => c.id === "format-heading-2")!.run();
    expect(ran).toEqual(["heading-2"]);
    void commands.find((c) => c.id === "insert-code-block")!.run();
    expect(ran).toEqual(["heading-2", "code-block"]);
  });

  it("attaches the files of the dialog, nothing on cancel, and reports an error", async () => {
    const attachPaths = vi.fn().mockResolvedValue(undefined);
    const errors: unknown[] = [];
    TestBed.overrideProvider(EditorService, { useValue: { handle: { attachPaths } } });
    TestBed.overrideProvider(AppActionsService, {
      useValue: {
        run: (action: () => Promise<unknown>) => action().catch((e: unknown) => errors.push(e)),
      },
    });
    const command = TestBed.runInInjectionContext(formatCommands).find(
      (c) => c.id === "insert-attachment",
    )!;

    dialog.open.mockResolvedValueOnce(null);
    await command.run();
    expect(attachPaths).not.toHaveBeenCalled();

    dialog.open.mockResolvedValueOnce(["/a.png", "/b.pdf"]);
    await command.run();
    expect(dialog.open).toHaveBeenLastCalledWith({ multiple: true, directory: false });
    expect(attachPaths).toHaveBeenCalledExactlyOnceWith(["/a.png", "/b.pdf"], {
      belowFrontmatter: true,
    });

    const failure = new Error("no space");
    attachPaths.mockRejectedValueOnce(failure);
    dialog.open.mockResolvedValueOnce(["/a.png"]);
    await command.run();
    expect(errors).toEqual([failure]);
  });

  it("gives every command of the toolbar and its menu an icon", () => {
    const own = [fileCommands, noteCommands, windowCommands].flatMap((set) =>
      TestBed.runInInjectionContext(set),
    );
    const byId = new Map(own.map((c) => [c.id, c]));
    // The other two are registered by the shell and the terminal service.
    const elsewhere = ["note-history", "toggle-terminal"];
    const ids = [
      ...DEFAULT_TOOLBAR_COMMANDS.filter((id) => id !== TOOLBAR_SEPARATOR),
      ...TOOLBAR_MENU.flat(),
    ].filter((id) => !elsewhere.includes(id));
    expect(ids.filter((id) => !byId.get(id)?.icon)).toEqual([]);
    expect(byId.get("bookmark-note")?.active).toBeDefined();
  });

  it("offers no split command on the phone, also with a stored split (#1409)", () => {
    TestBed.overrideProvider(TabsService, { useValue: { split: () => true } });
    TestBed.overrideProvider(DocumentService, { useValue: { path: () => "/v/a.md" } });
    const commands = TestBed.runInInjectionContext(windowCommands);
    const offered = () =>
      ["split-right", "unsplit", "focus-other-pane"].map((id) =>
        commands.find((c) => c.id === id)!.when!(),
      );
    expect(offered()).toEqual([true, true, true]);
    const width = window.innerWidth;
    window.innerWidth = 390;
    try {
      expect(offered()).toEqual([false, false, false]);
    } finally {
      window.innerWidth = width;
    }
  });

  it("registers the window commands", () => {
    expect(ids(windowCommands)).toEqual([
      "command-palette",
      "new-tab",
      "keep-tab-open",
      "close-tab",
      "close-other-tabs",
      "close-tabs-right",
      "close-all-tabs",
      "next-tab",
      "previous-tab",
      "split-right",
      "unsplit",
      "focus-other-pane",
      "show-log",
      "copy-log",
      "reveal-log-folder",
    ]);
  });

  it("registers the Git commands", () => {
    expect(ids(gitCommands)).toEqual(["git-sync"]);
  });

  it("registers the view commands", () => {
    expect(ids(viewCommands)).toEqual(
      expect.arrayContaining([
        "toggle-editor",
        "toggle-reading",
        "toggle-base-source",
        "edit-base",
        "new-note-in-base",
        "toggle-base-filters",
        "save-mind-map",
        "view-live",
        "view-source",
        "view-reading",
        "toggle-backlinks",
        "toggle-related",
        "toggle-outline",
        "show-properties-panel",
        "toggle-properties",
        "toggle-formatting-toolbox",
        "toggle-link-preview",
        "toggle-math",
        "cycle-theme",
        "zoom-in",
        "zoom-out",
        "zoom-reset",
      ]),
    );
  });

  it("registers every command once, and Print before the properties toggle that shares its key", () => {
    const registry = TestBed.inject(CommandRegistry);
    TestBed.runInInjectionContext(() => TestBed.inject(AppCommandsService).register());
    const all = registry.all().map((c) => c.id);
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBeGreaterThanOrEqual(73);
    expect(all.indexOf("print")).toBeLessThan(all.indexOf("toggle-properties"));
  });
});
