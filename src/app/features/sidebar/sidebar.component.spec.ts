// @vitest-environment jsdom
/* oxlint-disable typescript/no-explicit-any -- the spec calls protected members of the component under test through `as any` */
import "@angular/compiler";
import { ApplicationRef, ElementRef, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(), open: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));

import { MindMapService } from "../../core/mind-map/mind-map.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { BookmarksService } from "../../core/bookmarks/bookmarks.service";
import { NewLinkService } from "../../core/links/new-link.service";
import { DocumentService } from "../../core/file/document.service";
import { GitService } from "../../core/git/git.service";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { SettingsService } from "../../core/settings/settings.service";
import { ChangesService } from "../../core/git/changes.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { FolderRolesService } from "../../core/workspace/folder-roles.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import type { TreeNode } from "../../core/workspace/workspace.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { WorkspacesService } from "../../core/workspace/workspaces.service";
import { SidebarComponent } from "./sidebar.component";
import { backend } from "../../core/file/backend";
import { AppActionsService } from "../../core/shell/app-actions.service";
import { PaletteService } from "../../core/commands/palette.service";
import {
  key,
  node,
  opsMock,
  rolesMock,
  shortcutsMock,
  tabsMock,
  terminalMock,
  workspaceMock,
} from "./sidebar.component.testing";

describe("SidebarComponent tree", () => {
  const rows = [
    node("alpha", "dir", 0, true),
    node("a.md", "file", 1),
    node("beta.md", "file", 0),
    node("box", "dir", 0),
  ];
  const workspace = workspaceMock(rows);
  const gitStatus = signal<{
    changes: { path: string; kind: string; untracked?: boolean }[];
  } | null>(null);
  const treeGitStatus = signal(true);
  const treeShowAll = signal(false);
  const ops = opsMock();
  const roles = rolesMock();
  const workspaces = {
    current: signal<object | null>(null),
    rootName: vi.fn((path: string) => (path === "/v" ? "Own" : path.split("/").pop())),
    renameRoot: vi.fn(async () => {}),
    addFolderWithDialog: vi.fn(async () => {}),
    removeFolder: vi.fn(async () => {}),
  };
  const tabs = tabsMock();
  const doc = { path: signal<string | null>(null), open: vi.fn() };
  const palette = { choose: vi.fn<PaletteService["choose"]>() };
  const actions = { run: vi.fn((action: () => Promise<unknown>) => action()) };
  let sidebar: SidebarComponent & Record<string, any>;
  let host: HTMLElement;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.clearAllMocks();
    workspace.treeFilter.set("");
    gitStatus.set(null);
    treeGitStatus.set(true);
    workspace.extraRoots.set([]);
    workspaces.current.set(null);
    workspaces.renameRoot.mockResolvedValue(undefined);
    host = document.createElement("div");
    host.innerHTML = rows
      .map((r) => `<div class="row" data-path="${r.dirPath ?? r.filePath}" tabindex="-1"></div>`)
      .join("");
    document.body.append(host);
    ops.trash.mockResolvedValue(undefined);
    ops.move.mockResolvedValue([]);
    workspace.toggle.mockResolvedValue(undefined);
    doc.open.mockResolvedValue(undefined);
    tabs.openPreview.mockResolvedValue(undefined);
    tabs.openPinned.mockResolvedValue(undefined);
    tabs.openEpub.mockResolvedValue(undefined);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: workspace },
        { provide: WorkspacesService, useValue: workspaces },
        { provide: DocumentService, useValue: doc },
        { provide: ChangesService, useValue: { unseenPaths: signal(new Set()) } },
        { provide: VaultOpsService, useValue: ops },
        { provide: PaletteService, useValue: palette },
        { provide: AppActionsService, useValue: actions },
        { provide: FolderRolesService, useValue: roles },
        { provide: TabsService, useValue: tabs },
        {
          provide: MindMapService,
          useValue: { startOfNote: () => ({ query: "" }), openNote: vi.fn() },
        },
        { provide: TerminalService, useValue: terminalMock },
        { provide: BookmarksService, useValue: { relative: () => null, items: () => [] } },
        { provide: GitService, useValue: { status: gitStatus } },
        { provide: SettingsService, useValue: { treeGitStatus, treeShowAll } },
        { provide: ShortcutService, useValue: shortcutsMock },
        { provide: ElementRef, useValue: new ElementRef(host) },
      ],
    });
    sidebar = TestBed.runInInjectionContext(() => new SidebarComponent()) as SidebarComponent &
      Record<string, any>;
  });

  it("offers New link here on the links folder and below, and opens the dialog there", () => {
    const entry = (n: TreeNode) => {
      sidebar.menu.set({ node: n });
      return sidebar.menuItems().find((i: { label?: string }) => i.label === "New link here");
    };
    expect(entry(node("alpha", "dir"))).toBeUndefined();
    expect(entry(node("Links2", "dir"))).toBeUndefined();
    expect(entry(node("Links/.archive", "dir", 1))).toBeUndefined();
    expect(entry(node("Links/note.md", "file", 1))).toBeUndefined();
    expect(entry(node("Links", "dir"))).toBeDefined();
    entry(node("Links/Recipes", "dir", 1)).command();
    expect(TestBed.inject(NewLinkService).dialog()).toEqual({ folder: "Links/Recipes" });
  });

  const focusedPath = () => (document.activeElement as HTMLElement | null)?.dataset["path"];

  it("opens the menu of the entry on a long press (#1668)", () => {
    vi.useFakeTimers();
    try {
      const openMenu = vi.spyOn(sidebar as any, "openMenu");
      const row = host.querySelector(".row")!;
      row.addEventListener("pointerdown", (e) =>
        sidebar.longPress.press(e as PointerEvent, rows[1]),
      );
      const touch = { pointerType: "touch", isPrimary: true, bubbles: true };
      row.dispatchEvent(new PointerEvent("pointerdown", touch));
      vi.advanceTimersByTime(500);
      expect(openMenu).toHaveBeenCalledWith(expect.any(PointerEvent), rows[1], row);
      expect(sidebar.menu()).toEqual({ node: rows[1] });
    } finally {
      sidebar.longPress.cancel();
      vi.useRealTimers();
    }
  });

  it("has one tab stop: the first row until another has the focus", () => {
    expect(rows.map((r) => sidebar.rowTabindex(r))).toEqual([0, -1, -1, -1]);
    sidebar.onKeydown(rows[0], key("ArrowDown"));
    expect(rows.map((r) => sidebar.rowTabindex(r))).toEqual([-1, 0, -1, -1]);
  });

  it("moves the focus with the arrows, Home and End", () => {
    sidebar.onKeydown(rows[0], key("ArrowDown"));
    expect(focusedPath()).toBe("/v/a.md");
    sidebar.onKeydown(rows[1], key("End"));
    expect(focusedPath()).toBe("/v/box");
    sidebar.onKeydown(rows[3], key("ArrowUp"));
    expect(focusedPath()).toBe("/v/beta.md");
    sidebar.onKeydown(rows[2], key("Home"));
    expect(focusedPath()).toBe("/v/alpha");
  });

  it("goes from a note to its folder with left, and collapses or expands a folder", () => {
    sidebar.onKeydown(rows[1], key("ArrowLeft"));
    expect(focusedPath()).toBe("/v/alpha");
    sidebar.onKeydown(rows[0], key("ArrowLeft"));
    expect(workspace.toggle).toHaveBeenCalledWith(rows[0], false);
    sidebar.onKeydown(rows[0], key("ArrowRight"));
    expect(focusedPath()).toBe("/v/a.md");
    sidebar.onKeydown(rows[3], key("ArrowRight"));
    expect(workspace.toggle).toHaveBeenCalledWith(rows[3], true);
  });

  it("jumps to the next row that starts with the typed letter", () => {
    sidebar.onKeydown(rows[0], key("b"));
    expect(focusedPath()).toBe("/v/beta.md");
    sidebar.onKeydown(rows[2], key("b", { ctrlKey: true }));
    expect(focusedPath()).toBe("/v/beta.md");
  });

  it("a double click on a note keeps it in a tab of its own, a folder or a modifier does not", async () => {
    await sidebar.pin(rows[1], new MouseEvent("dblclick"));
    expect(tabs.openPinned).toHaveBeenCalledWith("/v/a.md");
    await sidebar.pin(rows[1], new MouseEvent("dblclick", { shiftKey: true }));
    await sidebar.pin(rows[3], new MouseEvent("dblclick"));
    expect(tabs.openPinned).toHaveBeenCalledTimes(1);
  });

  it("opens an .epub in the reader, also with Alt, and reports a book that cannot be read", async () => {
    const book = node("Title.epub", "file");
    await sidebar.select(book, new MouseEvent("click"));
    await sidebar.select(book, new MouseEvent("click", { altKey: true }));
    await sidebar.pin(book, new MouseEvent("dblclick"));
    expect(tabs.openEpub).toHaveBeenCalledTimes(2);
    expect(tabs.openEpub).toHaveBeenCalledWith("/v/Title.epub");
    expect(tabs.openPreview).not.toHaveBeenCalled();
    expect(tabs.openInNewTab).not.toHaveBeenCalled();
    expect(tabs.openPinned).not.toHaveBeenCalled();

    const failed = vi.fn();
    sidebar.failed.subscribe(failed);
    tabs.openEpub.mockRejectedValueOnce(new Error("gone"));
    await sidebar.select(book, new MouseEvent("click"));
    expect(failed).toHaveBeenCalledWith("gone");
  });

  it("opens a .pdf in the PDF tab, also with Alt, and a double click adds nothing", async () => {
    const pdf = node("Paper.PDF", "file");
    await sidebar.select(pdf, new MouseEvent("click"));
    await sidebar.select(pdf, new MouseEvent("click", { altKey: true }));
    await sidebar.pin(pdf, new MouseEvent("dblclick"));
    expect(tabs.openPdf).toHaveBeenCalledTimes(2);
    expect(tabs.openPdf).toHaveBeenCalledWith("/v/Paper.PDF");
    expect(tabs.openPreview).not.toHaveBeenCalled();
    expect(tabs.openInNewTab).not.toHaveBeenCalled();
    expect(tabs.openPinned).not.toHaveBeenCalled();

    const failed = vi.fn();
    sidebar.failed.subscribe(failed);
    tabs.openPdf.mockRejectedValueOnce(new Error("gone"));
    await sidebar.select(pdf, new MouseEvent("click"));
    expect(failed).toHaveBeenCalledWith("gone");
  });

  it("opens a .base file in its table tab, never as a note", async () => {
    const base = node("Library.base", "file");
    await sidebar.select(base, new MouseEvent("click"));
    await sidebar.select(base, new MouseEvent("click", { altKey: true }));
    await sidebar.pin(base, new MouseEvent("dblclick"));
    expect(tabs.openBase).toHaveBeenCalledTimes(2);
    expect(tabs.openBase).toHaveBeenCalledWith("/v/Library.base");
    expect(tabs.openPreview).not.toHaveBeenCalled();
    expect(tabs.openInNewTab).not.toHaveBeenCalled();
    expect(tabs.openPinned).not.toHaveBeenCalled();
  });

  it("starts renaming the new folder of the button and of the menu (#844)", async () => {
    ops.createFolder.mockResolvedValueOnce("/v/Untitled");
    await sidebar.newFolder();
    expect(ops.createFolder).toHaveBeenLastCalledWith("/v");
    expect(sidebar.renaming()).toBe("/v/Untitled");

    ops.createFolder.mockResolvedValueOnce("/v/box/Untitled");
    sidebar.menu.set({ node: rows[3] });
    sidebar
      .menuItems()
      .find((i: { label?: string }) => i.label === "New folder")
      .command();
    await vi.waitFor(() => expect(sidebar.renaming()).toBe("/v/box/Untitled"));
    expect(workspace.toggle).toHaveBeenCalledWith(rows[3], true);
    expect(ops.createFolder).toHaveBeenLastCalledWith("/v/box");
  });

  it("creates a base in the folder of the menu and opens it (#669)", async () => {
    ops.createBase.mockResolvedValueOnce("/v/box/Untitled.base");
    sidebar.menu.set({ node: rows[3] });
    sidebar
      .menuItems()
      .find((i: { label?: string }) => i.label === "New base")
      .command();
    await vi.waitFor(() => expect(tabs.openNewBase).toHaveBeenCalledWith("/v/box/Untitled.base"));
    expect(ops.createBase).toHaveBeenCalledWith("/v/box");
    expect(workspace.toggle).toHaveBeenCalledWith(rows[3], true);

    ops.createBase.mockResolvedValueOnce("/v/Untitled.base");
    sidebar.menu.set({ node: null });
    sidebar
      .menuItems()
      .find((i: { label?: string }) => i.label === "New base")
      .command();
    await vi.waitFor(() => expect(ops.createBase).toHaveBeenLastCalledWith("/v"));
  });

  it("creates the base of a folder from its menu, not for the root (#1020)", async () => {
    ops.createFolderBase.mockResolvedValueOnce("/v/box/box.base");
    sidebar.menu.set({ node: rows[3] });
    sidebar
      .menuItems()
      .find((i: { label?: string }) => i.label === "New base of this folder")
      .command();
    await vi.waitFor(() => expect(tabs.openNewBase).toHaveBeenCalledWith("/v/box/box.base"));
    expect(ops.createFolderBase).toHaveBeenCalledWith("/v/box");

    sidebar.menu.set({ node: null });
    expect(
      sidebar.menuItems().some((i: { label?: string }) => i.label === "New base of this folder"),
    ).toBe(false);
  });

  it("selects several rows with Ctrl and Shift and does not open them", async () => {
    await sidebar.select(rows[1], new MouseEvent("click"));
    expect(tabs.openPreview).toHaveBeenCalledWith("/v/a.md");
    await sidebar.select(rows[2], new MouseEvent("click", { ctrlKey: true }));
    expect([...sidebar.selection()]).toEqual(["/v/a.md", "/v/beta.md"]);
    await sidebar.select(rows[3], new MouseEvent("click", { shiftKey: true }));
    expect([...sidebar.selection()].sort()).toEqual(["/v/beta.md", "/v/box"]);
    expect(tabs.openPreview).toHaveBeenCalledTimes(1);
  });

  it("deletes the selection, but only the row when it is not selected", async () => {
    sidebar.selection.set(new Set(["/v/a.md", "/v/beta.md"]));
    sidebar.onKeydown(rows[2], key("Delete"));
    await vi.waitFor(() => expect(ops.trash).toHaveBeenCalledTimes(2));
    expect(ops.trash.mock.calls.map((c) => c[0])).toEqual(["/v/a.md", "/v/beta.md"]);
    ops.trash.mockClear();
    sidebar.onKeydown(rows[3], key("Delete"));
    await vi.waitFor(() => expect(ops.trash).toHaveBeenCalledWith("/v/box"));
    expect(ops.trash).toHaveBeenCalledTimes(1);
  });

  it("moves the dragged selection onto a folder, and refuses a note as the target", async () => {
    sidebar.selection.set(new Set(["/v/a.md", "/v/beta.md"]));
    const start = { dataTransfer: { setData: vi.fn(), effectAllowed: "" } } as unknown as DragEvent;
    sidebar.dragStart(start, rows[2]);
    const over = (_target: TreeNode) =>
      ({
        stopPropagation: vi.fn(),
        preventDefault: vi.fn(),
        dataTransfer: { dropEffect: "" },
      }) as unknown as DragEvent;
    const noteOver = over(rows[1]);
    sidebar.dragOver(noteOver, rows[1]);
    expect(noteOver.preventDefault).not.toHaveBeenCalled();
    const folderOver = over(rows[3]);
    sidebar.dragOver(folderOver, rows[3]);
    expect(folderOver.preventDefault).toHaveBeenCalled();
    expect(sidebar.dropTarget()).toBe("/v/box");
    await sidebar.drop(over(rows[3]), rows[3]);
    expect(ops.move).toHaveBeenCalledWith(["/v/a.md", "/v/beta.md"], "/v/box");
  });

  const moveEntry = (n: TreeNode | null) => {
    sidebar.menu.set({ node: n });
    return sidebar.menuItems().find((i: { label?: string }) => i.label === "Move to…");
  };

  it("offers Move to… for a file and a folder and moves it to the chosen folder (#1944)", async () => {
    vi.spyOn(backend, "listFolders").mockResolvedValue(["alpha", "box"]);
    ops.move.mockResolvedValue(["/v/box/beta.md"]);
    expect(moveEntry(null)).toBeUndefined();
    expect(moveEntry(rows[0])).toBeDefined();
    moveEntry(rows[2]).command();
    await vi.waitFor(() => expect(palette.choose).toHaveBeenCalled());
    const [choices, title] = palette.choose.mock.calls[0];
    expect(title).toBe("Move beta.md to…");
    expect(choices.map((c) => c.label)).toEqual(["/ (vault root)", "alpha", "box"]);
    await choices[2].run();
    expect(ops.move).toHaveBeenCalledWith(["/v/beta.md"], "/v/box");
    expect(sidebar.selection()).toEqual(new Set(["/v/box/beta.md"]));
  });

  it("moves through the app actions, and offers no move for a root (#1944)", async () => {
    vi.spyOn(backend, "listFolders").mockResolvedValue(["box"]);
    actions.run.mockResolvedValueOnce(undefined);
    moveEntry(rows[2]).command();
    await vi.waitFor(() => expect(palette.choose).toHaveBeenCalled());
    await palette.choose.mock.calls[0][0][1].run();
    // Reported by the app, not by the sidebar, which the drawer of the phone may have dropped.
    expect(actions.run).toHaveBeenCalledOnce();
    const extra = node("other", "dir");
    workspace.extraRoots.set([extra]);
    expect(moveEntry(extra)).toBeUndefined();
  });

  it("forgets a cancelled drag", () => {
    sidebar.dragStart({ dataTransfer: { setData: vi.fn() } } as unknown as DragEvent, rows[1]);
    sidebar.dragEnd();
    const over = { stopPropagation: vi.fn(), preventDefault: vi.fn() } as unknown as DragEvent;
    sidebar.dragOver(over, rows[3]);
    expect(over.preventDefault).not.toHaveBeenCalled();
  });

  it("reports a refused move", async () => {
    const errors: string[] = [];
    sidebar.failed.subscribe((e: string) => errors.push(e));
    ops.move.mockRejectedValue(new Error("Not moved: a.md already exists in box."));
    sidebar.dragStart({ dataTransfer: { setData: vi.fn() } } as unknown as DragEvent, rows[1]);
    await sidebar.drop(
      { stopPropagation: vi.fn(), preventDefault: vi.fn() } as unknown as DragEvent,
      rows[3],
    );
    expect(errors[0]).toContain("already exists");
  });

  it("decorates changed notes and their folders, and not when the setting is off", () => {
    gitStatus.set({
      changes: [
        { path: "alpha/a.md", kind: "modified" },
        { path: "beta.md", kind: "added", untracked: true },
      ],
    });
    expect(sidebar.decoration().files.get("/v/alpha/a.md")).toBe("M");
    expect(sidebar.decoration().files.get("/v/beta.md")).toBe("U");
    expect(sidebar.decoration().folders.has("/v/alpha")).toBe(true);
    treeGitStatus.set(false);
    expect(sidebar.decoration().files.size).toBe(0);
    treeGitStatus.set(true);
    gitStatus.set(null);
    expect(sidebar.decoration().files.size).toBe(0);
  });

  it("shows the filtered rows and Escape clears the field", () => {
    workspace.filteredRows.set([rows[2]]);
    sidebar.setFilter("bet");
    expect(workspace.setTreeFilter).toHaveBeenCalledWith("bet");
    expect(sidebar.rows()).toEqual([rows[2]]);
    expect(sidebar.isOpen(rows[3])).toBe(true);
    const escape = key("Escape");
    sidebar.onFilterKeydown(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(workspace.setTreeFilter).toHaveBeenLastCalledWith("");
    expect(sidebar.rows()).toEqual(rows);
  });

  it("hides the filter field by default and the button shows and hides it", () => {
    expect(sidebar.filterShown()).toBe(false);
    sidebar.toggleFilter();
    expect(sidebar.filterShown()).toBe(true);
    sidebar.setFilter("bet");
    sidebar.toggleFilter();
    expect(sidebar.filterShown()).toBe(false);
    expect(workspace.setTreeFilter).toHaveBeenLastCalledWith("");
  });

  it("keeps the field visible while a filter text is set", () => {
    workspace.treeFilter.set("bet");
    expect(sidebar.filterShown()).toBe(true);
    expect(sidebar.filterOpen()).toBe(false);
  });

  it("Escape hides the field, clears the filter and focuses the tree", () => {
    sidebar.toggleFilter();
    sidebar.setFilter("bet");
    const escape = key("Escape");
    // While filtered only the match is rendered; the other rows come back after the clear.
    const hidden = [...host.querySelectorAll(".row")].filter(
      (r) => (r as HTMLElement).dataset["path"] !== "/v/beta.md",
    );
    hidden.forEach((r) => r.remove());
    sidebar.onFilterKeydown(escape);
    expect(sidebar.filterShown()).toBe(false);
    expect(workspace.setTreeFilter).toHaveBeenLastCalledWith("");
    host.innerHTML = rows
      .map((r) => `<div class="row" data-path="${r.dirPath ?? r.filePath}" tabindex="-1"></div>`)
      .join("");
    TestBed.inject(ApplicationRef).tick();
    expect(focusedPath()).toBe("/v/alpha");
  });

  it("flashes the active row for 2 s after a reveal request, not without one", () => {
    vi.useFakeTimers();
    try {
      host.innerHTML = '<div class="row nixe-active-row" data-path="/v/a.md"></div>';
      TestBed.runInInjectionContext(() => TestBed.flushEffects?.());
      workspace.revealRequest.set(1);
      TestBed.flushEffects?.();
      vi.advanceTimersByTime(1);
      expect(sidebar.flashed()).toBe("/v/a.md");
      vi.advanceTimersByTime(2000);
      expect(sidebar.flashed()).toBeNull();
    } finally {
      workspace.revealRequest.set(0);
      vi.useRealTimers();
    }
  });
  describe("reload button", () => {
    it("reads the tree again", async () => {
      await sidebar["reload"]();
      expect(workspace.reloadTree).toHaveBeenCalledOnce();
    });

    it("reports a failure", async () => {
      workspace.reloadTree.mockRejectedValueOnce(new Error("gone"));
      const failed = vi.fn();
      sidebar.failed.subscribe(failed);
      await sidebar["reload"]();
      expect(failed).toHaveBeenCalledWith("gone");
    });
  });

  describe("root names (#497)", () => {
    const input = (value: string) => ({ value }) as HTMLInputElement;

    it("offers Rename root on a further root of a workspace only", () => {
      workspace.extraRoots.set([rows[3]]);
      sidebar.menu.set({ node: rows[3] });
      const labels = (sidebar.menuItems() as { label?: string }[]).map((i) => i.label);
      expect(labels).toContain("Rename root");
      sidebar.menu.set({ node: rows[0] });
      expect((sidebar.menuItems() as { label?: string }[]).map((i) => i.label)).not.toContain(
        "Rename root",
      );
    });

    it("labels the first root with its own name", () => {
      expect(sidebar.rootLabel()).toBe("Own");
    });

    it("renames the root through the workspace, and not when the name is unchanged", async () => {
      workspaces.current.set({});
      sidebar.beginRenameRoot("/v");
      expect(sidebar.renamingRoot()).toBe("/v");
      await sidebar.commitRenameRoot("/v", input(" Books "));
      expect(workspaces.renameRoot).toHaveBeenCalledWith("/v", " Books ");
      expect(sidebar.renamingRoot()).toBeNull();
      sidebar.beginRenameRoot("/v");
      await sidebar.commitRenameRoot("/v", input("Own"));
      expect(workspaces.renameRoot).toHaveBeenCalledTimes(1);
    });

    it("does not start outside a workspace, and reports a refused name", async () => {
      sidebar.beginRenameRoot("/v");
      expect(sidebar.renamingRoot()).toBeNull();
      workspaces.current.set({});
      const failed = vi.fn();
      sidebar.failed.subscribe(failed);
      workspaces.renameRoot.mockRejectedValue('another root is called "x" already');
      sidebar.beginRenameRoot("/v");
      await sidebar.commitRenameRoot("/v", input("x"));
      expect(failed).toHaveBeenCalledWith('another root is called "x" already');
    });
  });

  describe("menus", () => {
    const labels = (items: { label?: string }[]) => items.map((i) => i.label);

    it("shows the shortcut of a command entry at its right", () => {
      sidebar.menu.set({ node: rows[1] });
      const items = sidebar.menuItems() as { label?: string; badge?: string }[];
      expect(items.find((i) => i.label === "New note")?.badge).toBe("Ctrl+N");
      expect(items.find((i) => i.label === "New folder")?.badge).toBe("Ctrl+Shift+N");
    });

    it("creates the mind map of a note (#1234)", async () => {
      sidebar.menu.set({ node: rows[1] });
      sidebar
        .menuItems()
        .find((i: { label?: string }) => i.label === "Create mind map")
        .command();
      expect(TestBed.inject(MindMapService).openNote).toHaveBeenCalledWith("/v/a.md");
    });

    it("references a file of the vault in the terminal, not a folder (#1362)", () => {
      sidebar.menu.set({ node: rows[1] });
      const entry = sidebar
        .menuItems()
        .find((i: { label?: string }) => i.label === "Reference in terminal");
      entry.command();
      expect(TestBed.inject(TerminalService).insertReference).toHaveBeenCalledWith("/v/a.md");
      sidebar.menu.set({ node: rows[0] });
      expect(labels(sidebar.menuItems())).not.toContain("Reference in terminal");
    });

    it("adds a folder from the empty area and removes a further root (#855)", () => {
      const run = (label: string) =>
        sidebar
          .menuItems()
          .find((i: { label?: string }) => i.label === label)
          .command();
      sidebar.menu.set({ node: null });
      run("Add folder to workspace…");
      expect(workspaces.addFolderWithDialog).toHaveBeenCalledOnce();
      const further = node("books", "dir", 0);
      workspace.extraRoots.set([further]);
      sidebar.menu.set({ node: further });
      expect(labels(sidebar.menuItems())).toContain("Add folder to workspace…");
      run("Remove folder from workspace");
      expect(workspaces.removeFolder).toHaveBeenCalledWith(further.dirPath);
    });

    it("offers the folder and file entries of the node the menu opened on", () => {
      sidebar.menu.set({ node: rows[1] });
      expect(labels(sidebar.menuItems())).toEqual([
        "New note",
        "New folder",
        "Bookmark",
        "Create mind map",
        "Reference in terminal",
        "Rename",
        "Move to…",
        "Delete",
        sidebar.revealLabel,
        "Show all files",
      ]);
      sidebar.menu.set({ node: rows[0] });
      expect(labels(sidebar.menuItems())).toEqual([
        "New note",
        "New folder",
        "New base",
        "New base of this folder",
        "Set folder role…",
        "Remove folder role",
        "Rename",
        "Move to…",
        "Delete",
        sidebar.revealLabel,
        "Show all files",
      ]);
    });

    it("offers no removal for a folder without a role and acts on the folder", () => {
      sidebar.menu.set({ node: rows[3] });
      const items = sidebar.menuItems();
      expect(labels(items)).toContain("Set folder role…");
      expect(labels(items)).not.toContain("Remove folder role");
      items.find((i: { label?: string }) => i.label === "Set folder role…").command();
      expect(roles.openDialog).toHaveBeenCalledWith("/v/box");
      sidebar.menu.set({ node: rows[0] });
      sidebar
        .menuItems()
        .find((i: { label?: string }) => i.label === "Remove folder role")
        .command();
      expect(roles.remove).toHaveBeenCalledWith("alpha");
    });

    it("titles the row of a folder with a role and no other row", () => {
      expect(sidebar.roleTitle(rows[0])).toBe("Folder role: inbox");
      expect(sidebar.roleTitle(rows[3])).toBeNull();
      expect(sidebar.roleTitle(rows[1])).toBeNull();
    });

    it("emits the warning of a deletion that leaves a role behind", async () => {
      const warned: string[] = [];
      sidebar.warned.subscribe((w: string) => warned.push(w));
      ops.trash.mockResolvedValueOnce("the role stays");
      sidebar.onKeydown(rows[0], key("Delete"));
      await vi.waitFor(() => expect(warned).toEqual(["the role stays"]));
    });

    it("offers only the creating and revealing entries on the empty area", () => {
      sidebar.menu.set({ node: null });
      expect(labels(sidebar.menuItems())).toEqual([
        "New note",
        "New folder",
        "New base",
        "Add folder to workspace…",
        sidebar.revealLabel,
        "Show all files",
      ]);
    });

    it("deletes the node of the menu even after the menu state is cleared", () => {
      sidebar.menu.set({ node: rows[2] });
      const del = sidebar.menuItems().find((i: { label?: string }) => i.label === "Delete");
      sidebar.menu.set(null);
      del.command({});
      expect(ops.trash).toHaveBeenCalled();
    });

    it("toggles the hidden files from the menu and marks the state (#676)", () => {
      sidebar.menu.set({ node: null });
      const entry = () =>
        sidebar.menuItems().find((i: { label?: string }) => i.label?.endsWith("Show all files"));
      expect(entry().label).toBe("Show all files");
      entry().command();
      expect(workspace.toggleShowAll).toHaveBeenCalledTimes(1);
      treeShowAll.set(true);
      expect(entry().label).toBe("✓ Show all files");
      treeShowAll.set(false);
    });

    it("marks the current sort order and sets another one", () => {
      const items = sidebar.sortItems();
      expect(items.filter((i: { label: string }) => i.label.startsWith("✓ "))).toHaveLength(1);
      const other = items.find((i: { label: string }) => !i.label.startsWith("✓ "));
      other.command({});
      expect(workspace.setSort).toHaveBeenCalled();
    });
  });
});
