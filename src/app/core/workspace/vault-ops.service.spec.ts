// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));

import { ask } from "@tauri-apps/plugin-dialog";

import { BookmarksService } from "../bookmarks/bookmarks.service";
import { EditorService } from "../editor/editor.service";
import { backend } from "../file/backend";
import { DocumentService } from "../file/document.service";
import { LocalNoteService } from "../graph/local-note.service";
import { TabsService } from "../tabs/tabs.service";
import { FolderRolesService } from "./folder-roles.service";
import { NEW_BASE, ROLE_QUESTION_DELAY_MS, VaultOpsService } from "./vault-ops.service";
import { VaultUndoService } from "./vault-undo.service";
import { WorkspaceService } from "./workspace.service";

describe("VaultOpsService", () => {
  const path = signal<string | null>(null);
  const doc = { path, open: vi.fn(), close: vi.fn() };
  const workspace = { vaultRoot: signal("/v"), reloadTree: vi.fn() };
  const editor = { editing: signal(false), handle: null };
  const bookmarks = {
    relative: (p: string) => (p.startsWith("/v/") ? p.slice(3) : null),
    renamed: vi.fn(),
  };
  const undo = {
    author: () => ({ name: "A", email: "a@x" }),
    offer: vi.fn(),
  };
  const roles = {
    reload: vi.fn(),
    roles: vi.fn(() => [] as { role: string; path: string }[]),
    deleteWarning: vi.fn((p: string) => (p === "/v/In" ? "a role stays" : null)),
  };
  const tabs = {
    flushFiles: vi.fn(),
    renameFileTabs: vi.fn(),
    closeFileTabs: vi.fn(),
    notice: signal<string | null>(null),
    savedHook: null as ((path: string) => void) | null,
  };
  let ops: VaultOpsService;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  const localNote = { renamed: vi.fn() };

  beforeEach(() => {
    vi.restoreAllMocks();
    doc.open = vi.fn().mockResolvedValue(undefined);
    doc.close = vi.fn();
    workspace.reloadTree = vi.fn().mockResolvedValue(undefined);
    path.set(null);
    bookmarks.renamed.mockReset();
    localNote.renamed.mockReset();
    tabs.flushFiles = vi.fn().mockResolvedValue(undefined);
    tabs.renameFileTabs = vi.fn();
    tabs.closeFileTabs = vi.fn();
    tabs.notice.set(null);
    undo.offer = vi.fn().mockResolvedValue(undefined);
    editor.editing.set(false);
    vi.spyOn(backend, "newNoteLocation").mockResolvedValue({ location: "root", folder: "" });
    vi.spyOn(backend, "listDir").mockResolvedValue([]);
    vi.spyOn(backend, "createDir").mockResolvedValue(undefined);
    vi.spyOn(backend, "createFile").mockResolvedValue(undefined);
    vi.spyOn(backend, "renamePath").mockResolvedValue({ value: [], operation: null });
    vi.spyOn(backend, "pathExists").mockResolvedValue(false);
    vi.spyOn(backend, "isDir").mockResolvedValue(false);
    vi.spyOn(backend, "relinkPreview").mockResolvedValue([]);
    vi.mocked(ask).mockReset();
    vi.mocked(ask).mockResolvedValue(true);
    vi.spyOn(backend, "trashPath").mockResolvedValue({ value: "/v/.trash/x", operation: null });
    vi.spyOn(backend, "lastVaultOperation").mockResolvedValue(null);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: workspace },
        { provide: DocumentService, useValue: doc },
        { provide: EditorService, useValue: editor },
        { provide: BookmarksService, useValue: bookmarks },
        { provide: VaultUndoService, useValue: undo },
        { provide: FolderRolesService, useValue: roles },
        { provide: TabsService, useValue: tabs },
        { provide: LocalNoteService, useValue: localNote },
      ],
    });
    ops = TestBed.inject(VaultOpsService);
  });

  it("tells the bookmarks about a rename, with vault-relative paths", async () => {
    await ops.rename("/v/dir/a.md", "b.md");
    expect(bookmarks.renamed).toHaveBeenCalledWith("dir/a.md", "dir/b.md");
  });

  it("creates Untitled.md in the vault root and opens it", async () => {
    await expect(ops.createNote()).resolves.toBe("/v/Untitled.md");
    expect(backend.createFile).toHaveBeenCalledWith("/v/Untitled.md");
    expect(doc.open).toHaveBeenCalledWith("/v/Untitled.md");
    expect(workspace.reloadTree).toHaveBeenCalled();
  });

  it("numbers the name when it is taken", async () => {
    vi.spyOn(backend, "listDir").mockResolvedValue([
      { name: "Untitled.md", path: "/v/Untitled.md", isDir: false, hasOrder: false },
    ]);
    await expect(ops.createNote()).resolves.toBe("/v/Untitled 1.md");
  });

  it("uses the folder of app.json", async () => {
    vi.spyOn(backend, "newNoteLocation").mockResolvedValue({ location: "folder", folder: "Inbox" });
    await expect(ops.createNote()).resolves.toBe("/v/Inbox/Untitled.md");
    expect(backend.createDir).toHaveBeenCalledWith("/v/Inbox");
  });

  it("uses the folder of the open note for the setting `current`", async () => {
    vi.spyOn(backend, "newNoteLocation").mockResolvedValue({ location: "current", folder: "" });
    path.set("/v/work/a.md");
    await expect(ops.createNote()).resolves.toBe("/v/work/Untitled.md");
  });

  it("falls back to the root when the setting cannot be read", async () => {
    vi.spyOn(backend, "newNoteLocation").mockRejectedValue("x");
    await expect(ops.createNote()).resolves.toBe("/v/Untitled.md");
  });

  it("creates the target of an unresolved link by the same rule", async () => {
    vi.spyOn(backend, "newNoteLocation").mockResolvedValue({ location: "folder", folder: "Inbox" });
    await expect(ops.createNoteForLink("Idea")).resolves.toBe("/v/Inbox/Idea.md");
    expect(doc.open).toHaveBeenCalledWith("/v/Inbox/Idea.md");
    await expect(ops.createNoteForLink("a/b/Deep")).resolves.toBe("/v/a/b/Deep.md");
    await expect(ops.createNoteForLink("  ")).resolves.toBeNull();
  });

  it("creates a note, a base and a link target in the vault root, which the backend does not create (#899)", async () => {
    // The backend refuses its own root: `create_dir` of the vault root is "outside the vault".
    vi.spyOn(backend, "createDir").mockImplementation((dir) =>
      dir === "/v" ? Promise.reject("outside the vault: /v") : Promise.resolve(),
    );
    vi.spyOn(backend, "replaceTextFile").mockResolvedValue(undefined);
    await expect(ops.createBase()).resolves.toBe("/v/Untitled.base");
    await expect(ops.createNote()).resolves.toBe("/v/Untitled.md");
    await expect(ops.createNoteForLink("Idea")).resolves.toBe("/v/Idea.md");
    expect(backend.createDir).not.toHaveBeenCalled();
  });

  it("creates Untitled.base with one table view in the new-note folder (#669)", async () => {
    vi.spyOn(backend, "newNoteLocation").mockResolvedValue({ location: "folder", folder: "Inbox" });
    const replace = vi.spyOn(backend, "replaceTextFile").mockResolvedValue(undefined);
    await expect(ops.createBase()).resolves.toBe("/v/Inbox/Untitled.base");
    expect(backend.createDir).toHaveBeenCalledWith("/v/Inbox");
    expect(backend.createFile).toHaveBeenCalledWith("/v/Inbox/Untitled.base");
    expect(replace).toHaveBeenCalledWith("/v/Inbox/Untitled.base", "", NEW_BASE);
    expect(NEW_BASE).toContain("type: table");
    expect(NEW_BASE).toContain("- file.name");
    expect(workspace.reloadTree).toHaveBeenCalled();
    expect(doc.open).not.toHaveBeenCalled();
  });

  it("numbers a new base in the chosen folder and never overwrites (#669)", async () => {
    vi.spyOn(backend, "replaceTextFile").mockResolvedValue(undefined);
    vi.spyOn(backend, "listDir").mockResolvedValue([
      { name: "untitled.base", path: "/v/d/untitled.base", isDir: false, hasOrder: false },
    ]);
    await expect(ops.createBase("/v/d")).resolves.toBe("/v/d/Untitled 1.base");
    vi.spyOn(backend, "createFile").mockRejectedValue("exists");
    await expect(ops.createBase("/v/d")).rejects.toBe("exists");
    expect(backend.replaceTextFile).toHaveBeenCalledTimes(1);
  });

  it("duplicates a base to <Name> copy.base beside it, numbered if taken (#1022)", async () => {
    vi.spyOn(backend, "readTextFile").mockResolvedValue("views: []\n");
    vi.spyOn(backend, "replaceTextFile").mockResolvedValue(undefined);
    vi.spyOn(backend, "listDir").mockResolvedValue([
      { name: "Books.base", path: "/v/d/Books.base", isDir: false, hasOrder: false },
      { name: "Books copy.base", path: "/v/d/Books copy.base", isDir: false, hasOrder: false },
    ]);
    await expect(ops.duplicateBase("/v/d/Books.base")).resolves.toBe("/v/d/Books copy 1.base");
    expect(backend.createFile).toHaveBeenCalledWith("/v/d/Books copy 1.base");
    expect(backend.replaceTextFile).toHaveBeenCalledWith(
      "/v/d/Books copy 1.base",
      "",
      "views: []\n",
    );
    expect(workspace.reloadTree).toHaveBeenCalled();
  });

  it("creates the base of a folder with its five most used properties, numbered (#1020)", async () => {
    const props = ["a", "b", "c", "d", "e", "f"].map((name) => ({ name, count: 1, type: "text" }));
    const spy = vi.spyOn(backend, "properties").mockResolvedValue(props as never);
    const replace = vi.spyOn(backend, "replaceTextFile").mockResolvedValue(undefined);
    vi.spyOn(backend, "listDir").mockResolvedValue([
      { name: "Books.base", path: "/v/Books/Books.base", isDir: false, hasOrder: false },
    ]);
    await expect(ops.createFolderBase("/v/Books")).resolves.toBe("/v/Books/Books 1.base");
    expect(spy).toHaveBeenCalledWith("Books");
    const text = replace.mock.calls[0]![2] as string;
    expect(text).toContain('filters: file.inFolder("Books")');
    expect(text).toContain("- file.name\n      - a\n      - b\n      - c\n      - d\n      - e\n");
    expect(text).not.toContain("      - f\n");
  });

  it("gives a folder without notes the name and the filter only (#1020)", async () => {
    vi.spyOn(backend, "properties").mockResolvedValue([]);
    const replace = vi.spyOn(backend, "replaceTextFile").mockResolvedValue(undefined);
    await ops.createFolderBase("/v/Empty");
    expect(replace.mock.calls[0]![2]).toBe(
      'filters: file.inFolder("Empty")\nviews:\n  - type: table\n    name: Table\n    order:\n      - file.name\n',
    );
  });

  it("creates a numbered folder", async () => {
    vi.spyOn(backend, "listDir").mockResolvedValue([
      { name: "Untitled", path: "/v/Untitled", isDir: true, hasOrder: false },
    ]);
    await expect(ops.createFolder("/v")).resolves.toBe("/v/Untitled 1");
    expect(backend.createDir).toHaveBeenCalledWith("/v/Untitled 1");
  });

  it("numbers past a folder the tree leaves out (#844)", async () => {
    // Stands for `list_dir`: a folder of unlisted files comes only when all files are shown.
    vi.spyOn(backend, "listDir").mockImplementation(async (_dir, filter) =>
      filter?.showAll
        ? [{ name: "Untitled", path: "/v/Untitled", isDir: true, hasOrder: false, modified: 0 }]
        : [],
    );
    await expect(ops.createFolder("/v")).resolves.toBe("/v/Untitled 1");
  });

  it("creates a folder with the given name", async () => {
    await expect(ops.createFolder("/v", "Recipes")).resolves.toBe("/v/Recipes");
    expect(backend.createDir).toHaveBeenCalledWith("/v/Recipes");
  });

  it("dissolves a collection and the tabs follow what moved", async () => {
    const dissolve = vi
      .spyOn(backend, "dissolveCollection")
      .mockResolvedValue({ value: [{ from: "Links/A/Sub", to: "Links/Sub" }], operation: null });
    await ops.dissolveCollection("A");
    expect(dissolve).toHaveBeenCalledWith("A", undo.author());
    expect(tabs.flushFiles).toHaveBeenCalledWith("/v");
    expect(tabs.flushFiles.mock.invocationCallOrder[0]).toBeLessThan(
      dissolve.mock.invocationCallOrder[0],
    );
    expect(tabs.renameFileTabs).toHaveBeenCalledWith("/v/Links/A/Sub", "/v/Links/Sub");
    expect(workspace.reloadTree).toHaveBeenCalled();
  });

  it("renames and the tabs follow", async () => {
    await expect(ops.rename("/v/d", "e")).resolves.toBe("/v/e");
    expect(backend.renamePath).toHaveBeenCalledWith("/v/d", "/v/e", undo.author());
    expect(tabs.renameFileTabs).toHaveBeenCalledWith("/v/d", "/v/e");
  });

  it("writes the unsaved text of the tabs first and the tabs follow the renamed base", async () => {
    await ops.rename("/v/Books.base", "Reads.base");
    expect(tabs.flushFiles).toHaveBeenCalledWith("/v/Books.base");
    expect(tabs.flushFiles.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(backend.renamePath).mock.invocationCallOrder[0],
    );
    expect(tabs.renameFileTabs).toHaveBeenCalledWith("/v/Books.base", "/v/Reads.base");
    expect(localNote.renamed).toHaveBeenCalledWith("/v/Books.base", "/v/Reads.base");
  });

  it("lists the notes a folder rename changes and renames after the user agrees", async () => {
    vi.spyOn(backend, "isDir").mockResolvedValue(true);
    vi.spyOn(backend, "relinkPreview").mockResolvedValue([{ path: "a.md", links: 2 }]);
    await expect(ops.rename("/v/d", "e")).resolves.toBe("/v/e");
    expect(backend.relinkPreview).toHaveBeenCalledWith("/v/d", "/v/e");
    expect(vi.mocked(ask).mock.calls[0][0]).toContain("a.md (2)");
    expect(backend.renamePath).toHaveBeenCalledWith("/v/d", "/v/e", undo.author());
  });

  it("does not rename a folder when the user declines the confirmation", async () => {
    vi.spyOn(backend, "isDir").mockResolvedValue(true);
    vi.spyOn(backend, "relinkPreview").mockResolvedValue([{ path: "a.md", links: 1 }]);
    vi.mocked(ask).mockResolvedValue(false);
    await expect(ops.rename("/v/d", "e")).resolves.toBe("/v/d");
    expect(backend.renamePath).not.toHaveBeenCalled();
    expect(workspace.reloadTree).not.toHaveBeenCalled();
  });

  it("renames a folder without asking when no link changes", async () => {
    vi.spyOn(backend, "isDir").mockResolvedValue(true);
    await ops.rename("/v/d", "e");
    expect(ask).not.toHaveBeenCalled();
    expect(backend.renamePath).toHaveBeenCalled();
  });

  it("renames a note without asking when no link changes", async () => {
    await ops.rename("/v/a.md", "b");
    expect(backend.relinkPreview).toHaveBeenCalledWith("/v/a.md", "/v/b.md");
    expect(ask).not.toHaveBeenCalled();
    expect(backend.renamePath).toHaveBeenCalled();
  });

  it("lists the notes a single note rename changes first", async () => {
    vi.spyOn(backend, "relinkPreview").mockResolvedValue([{ path: "x.md", links: 3 }]);
    await expect(ops.rename("/v/a.md", "b")).resolves.toBe("/v/b.md");
    const [text, options] = vi.mocked(ask).mock.calls[0];
    expect(text).toContain("x.md (3)");
    expect(options).toMatchObject({ title: "Rename note" });
  });

  it("does not rename a note when the user declines the list", async () => {
    vi.spyOn(backend, "relinkPreview").mockResolvedValue([{ path: "x.md", links: 3 }]);
    vi.mocked(ask).mockResolvedValue(false);
    await expect(ops.rename("/v/a.md", "b")).resolves.toBe("/v/a.md");
    expect(backend.renamePath).not.toHaveBeenCalled();
    expect(undo.offer).not.toHaveBeenCalled();
  });

  describe("Undo (#1842)", () => {
    const commit = (id: string) => ({ id, kind: "rename", message: `rename: ${id}` });
    const renamed = (id: string | null) => ({ value: [], operation: id ? commit(id) : null });
    const offered = () => undo.offer.mock.calls.map(([op]) => (op as { id: string } | null)?.id);

    it("offers the operation of a rename, a move, a delete and a dissolve", async () => {
      vi.mocked(backend.renamePath)
        .mockResolvedValueOnce(renamed("r"))
        .mockResolvedValueOnce(renamed("m"))
        .mockResolvedValueOnce(renamed("l"));
      vi.mocked(backend.trashPath).mockResolvedValue({ value: "t", operation: commit("t") });
      vi.spyOn(backend, "dissolveCollection").mockResolvedValue({
        value: [],
        operation: commit("d"),
      });
      await ops.rename("/v/a.md", "b");
      await ops.move(["/v/b.md"], "/v/d");
      await ops.relocate("/v/c.md", "/v/d/c.md", async () => undefined);
      await ops.trash("/v/d/b.md");
      await ops.dissolveCollection("A");
      expect(offered()).toEqual(["r", "m", "l", "t", "d"]);
    });

    it("offers no older operation after a rename of an ignored file", async () => {
      vi.mocked(backend.lastVaultOperation).mockResolvedValue(commit("older"));
      await ops.rename("/v/x.log", "y.log");
      await ops.move(["/v/y.log"], "/v/d");
      expect(offered()).toEqual([undefined, undefined]);
    });

    it("offers the last commit of a move whose last entry is ignored", async () => {
      vi.mocked(backend.renamePath)
        .mockResolvedValueOnce(renamed("a"))
        .mockResolvedValueOnce(renamed(null));
      await ops.move(["/v/a.md", "/v/x.log"], "/v/d");
      expect(offered()).toEqual(["a"]);
    });

    it("offers a move that failed only after its commit", async () => {
      vi.mocked(backend.lastVaultOperation)
        .mockResolvedValueOnce(commit("older"))
        .mockResolvedValueOnce(commit("partial"));
      vi.mocked(backend.renamePath).mockRejectedValue("renamed, but a link stayed");
      await expect(ops.move(["/v/a.md"], "/v/d")).rejects.toBe("renamed, but a link stayed");
      expect(offered()).toEqual(["partial"]);
    });

    it("offers nothing when a move or a dissolve fails without a commit", async () => {
      vi.mocked(backend.lastVaultOperation).mockResolvedValue(commit("older"));
      vi.mocked(backend.renamePath).mockRejectedValue("denied");
      vi.spyOn(backend, "dissolveCollection").mockRejectedValue("denied");
      await expect(ops.move(["/v/a.md"], "/v/d")).rejects.toBe("denied");
      await expect(ops.dissolveCollection("A")).rejects.toBe("denied");
      expect(offered()).toEqual([undefined, undefined]);
    });
  });

  it("keeps .md when a note is renamed without an extension", async () => {
    await ops.rename("/v/a.md", "b");
    expect(backend.renamePath).toHaveBeenCalledWith("/v/a.md", "/v/b.md", undo.author());
    expect(doc.open).not.toHaveBeenCalled();
  });

  it("refuses an invalid name before it calls the backend", async () => {
    await expect(ops.rename("/v/a.md", "x/y")).rejects.toThrow("That is not a valid name.");
    expect(backend.renamePath).not.toHaveBeenCalled();
  });

  it("trashes a note after its tabs wrote their text, then closes its tabs", async () => {
    await ops.trash("/v/a.md");
    expect(tabs.flushFiles).toHaveBeenCalledWith("/v/a.md");
    expect(tabs.flushFiles.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(backend.trashPath).mock.invocationCallOrder[0],
    );
    expect(backend.trashPath).toHaveBeenCalledWith("/v/a.md", undo.author());
    expect(tabs.closeFileTabs).toHaveBeenCalledWith(["/v/a.md"]);
  });

  it("returns the warning of a folder with a role and reads the roles again", async () => {
    roles.reload.mockClear();
    expect(await ops.trash("/v/In")).toBe("a role stays");
    expect(roles.reload).toHaveBeenCalled();
    expect(await ops.trash("/v/b.md")).toBeNull();
  });

  it("reads the roles again after a rename, so their paths are the new ones", async () => {
    roles.reload.mockClear();
    await ops.rename("/v/In", "Eingang");
    expect(roles.reload).toHaveBeenCalled();
  });

  describe("relocate", () => {
    const changed = [{ path: "b.md", links: 1 }];

    it("runs the change first, then renames", async () => {
      const order: string[] = [];
      vi.mocked(backend.renamePath).mockImplementation(
        async () => (order.push("rename"), { value: [], operation: null }),
      );
      vi.spyOn(backend, "relinkPreview").mockResolvedValue([]);
      await expect(
        ops.relocate("/v/a.md", "/v/b.md", async () => void order.push("write")),
      ).resolves.toBe(true);
      expect(order).toEqual(["write", "rename"]);
      expect(ask).not.toHaveBeenCalled();
    });

    it("changes nothing when the user declines to update the links", async () => {
      vi.spyOn(backend, "relinkPreview").mockResolvedValue(changed);
      vi.mocked(ask).mockResolvedValue(false);
      const before = vi.fn();
      await expect(ops.relocate("/v/a.md", "/v/d/a.md", before)).resolves.toBe(false);
      expect(before).not.toHaveBeenCalled();
      expect(backend.renamePath).not.toHaveBeenCalled();
      expect(vi.mocked(ask).mock.calls[0]![1]).toMatchObject({ okLabel: "Move" });
    });
  });

  describe("link batches (#1028)", () => {
    const moved = {
      moved: [
        { from: "Links/A.md", to: "Links/R/A.md", archive: [] },
        { from: "Links/B.md", to: "Links/R/B.md", archive: [] },
      ],
      failed: [],
      relinked: [],
      warnings: [],
    };
    const moves = [
      { from: "Links/A.md", folder: "Links/R", archive: [] },
      { from: "Links/B.md", folder: "Links/R", archive: [] },
    ];

    it("lists the notes whose links change once for all links and moves them in one call", async () => {
      vi.spyOn(backend, "relinkPreview").mockImplementation(async (from) =>
        from === "/v/Links/A.md"
          ? [{ path: "Index.md", links: 1 }]
          : [
              { path: "Index.md", links: 1 },
              { path: "Other.md", links: 2 },
            ],
      );
      const batch = vi.spyOn(backend, "moveLinks").mockResolvedValue(moved);
      await expect(ops.moveLinks(moves)).resolves.toEqual(moved);
      expect(ask).toHaveBeenCalledTimes(1);
      const [text] = vi.mocked(ask).mock.calls[0]!;
      expect(text).toContain("Index.md (2)");
      expect(text).toContain("Other.md (2)");
      expect(backend.relinkPreview).toHaveBeenCalledWith("/v/Links/A.md", "/v/Links/R/A.md");
      expect(batch).toHaveBeenCalledTimes(1);
      expect(batch).toHaveBeenCalledWith(moves, undo.author());
      expect(bookmarks.renamed).toHaveBeenCalledWith("Links/A.md", "Links/R/A.md");
      expect(tabs.flushFiles).toHaveBeenCalledWith("/v/Links/B.md");
      expect(tabs.renameFileTabs).toHaveBeenCalledWith("/v/Links/B.md", "/v/Links/R/B.md");
      expect(workspace.reloadTree).toHaveBeenCalled();
    });

    it("moves nothing when the user declines, and asks nothing for Undo", async () => {
      vi.spyOn(backend, "relinkPreview").mockResolvedValue([{ path: "Index.md", links: 1 }]);
      const batch = vi.spyOn(backend, "moveLinks").mockResolvedValue(moved);
      vi.mocked(ask).mockResolvedValue(false);
      await expect(ops.moveLinks(moves)).resolves.toBeNull();
      expect(batch).not.toHaveBeenCalled();
      vi.mocked(ask).mockClear();
      await ops.moveLinks([{ from: "Links/R/A.md", to: "Links/A.md", archive: [] }], false);
      expect(ask).not.toHaveBeenCalled();
      expect(batch).toHaveBeenCalledTimes(1);
    });

    it("closes the tabs of the notes that went to the trash, not of those that failed", async () => {
      vi.spyOn(backend, "trashLinks").mockResolvedValue({
        trashed: [{ path: "Links/A.md", trashed: ".trash/A.md", files: [] }],
        failed: [],
        warnings: [],
      });
      await ops.trashLinks([
        { path: "Links/A.md", archive: [] },
        { path: "Links/B.md", archive: [] },
      ]);
      expect(backend.trashLinks).toHaveBeenCalledTimes(1);
      expect(tabs.flushFiles).toHaveBeenCalledWith("/v/Links/B.md");
      expect(tabs.closeFileTabs).toHaveBeenCalledWith(["/v/Links/A.md"]);
      expect(undo.offer).not.toHaveBeenCalled();
      expect(workspace.reloadTree).toHaveBeenCalled();
    });

    it("restores in one call", async () => {
      const notes = [{ path: "Links/A.md", trashed: ".trash/A.md", files: [] }];
      const restore = vi
        .spyOn(backend, "restoreLinks")
        .mockResolvedValue({ restored: ["Links/A.md"], failed: [], warnings: [] });
      await ops.restoreLinks(notes);
      expect(restore).toHaveBeenCalledWith(notes, undo.author());
      expect(workspace.reloadTree).toHaveBeenCalled();
    });
  });

  describe("move", () => {
    it("moves the entries into the folder", async () => {
      await expect(ops.move(["/v/a.md", "/v/b"], "/v/d")).resolves.toEqual(["/v/d/a.md", "/v/d/b"]);
      expect(backend.renamePath).toHaveBeenCalledWith("/v/a.md", "/v/d/a.md", undo.author());
      expect(backend.renamePath).toHaveBeenCalledWith("/v/b", "/v/d/b", undo.author());
      expect(bookmarks.renamed).toHaveBeenCalledWith("a.md", "d/a.md");
      expect(workspace.reloadTree).toHaveBeenCalled();
    });

    it("moves nothing when one name is taken in the folder", async () => {
      vi.spyOn(backend, "listDir").mockResolvedValue([
        { name: "A.md", path: "/v/d/A.md", isDir: false, hasOrder: false },
      ]);
      await expect(ops.move(["/v/b.md", "/v/a.md"], "/v/d")).rejects.toThrow(
        /a\.md already exists in d/,
      );
      expect(backend.renamePath).not.toHaveBeenCalled();
    });

    it("moves nothing when the name is taken by an entry the tree hides", async () => {
      vi.mocked(backend.pathExists).mockImplementation(async (p) => p === "/v/d/b");
      await expect(ops.move(["/v/a.md", "/v/b"], "/v/d")).rejects.toThrow(/b already exists/);
      expect(backend.renamePath).not.toHaveBeenCalled();
    });

    it("lists the notes with rewritten links and moves nothing when declined", async () => {
      vi.spyOn(backend, "relinkPreview").mockResolvedValue([{ path: "/v/n.md", links: 2 }]);
      vi.mocked(ask).mockResolvedValue(false);
      await expect(ops.move(["/v/a.md"], "/v/d")).resolves.toEqual([]);
      expect(vi.mocked(ask).mock.calls[0][0]).toContain("/v/n.md (2)");
      expect(backend.renamePath).not.toHaveBeenCalled();
    });

    it("the tabs follow a moved folder", async () => {
      await ops.move(["/v/b"], "/v/d");
      expect(tabs.renameFileTabs).toHaveBeenCalledWith("/v/b", "/v/d/b");
    });

    it("does nothing for an entry already in the folder", async () => {
      await expect(ops.move(["/v/d/a.md"], "/v/d")).resolves.toEqual([]);
      expect(backend.renamePath).not.toHaveBeenCalled();
    });
  });
  describe("the folder of a role (#1092)", () => {
    const config = "/v/.nixe/config.json";
    let current: { role: string; path: string }[];

    beforeEach(() => {
      current = [{ role: "areas", path: "Areas" }];
      roles.roles.mockImplementation(() => current);
      roles.reload.mockImplementation(async () => {
        current = [{ role: "areas", path: "Bereiche" }];
      });
      vi.spyOn(backend, "renameRoleFolder").mockResolvedValue({} as never);
      vi.spyOn(backend, "pathExists").mockImplementation(async (p) => p === "/v/Areas");
      vi.useFakeTimers();
    });

    afterEach(() => vi.useRealTimers());

    const settle = () => vi.advanceTimersByTimeAsync(ROLE_QUESTION_DELAY_MS);

    it("asks after a save of the config that moved a role to a missing folder, and renames on yes", async () => {
      tabs.savedHook?.(config);
      await settle();
      expect(backend.renameRoleFolder).toHaveBeenCalled();
      expect(vi.mocked(ask).mock.calls[0][0]).toContain("Areas");
      expect(backend.renameRoleFolder).toHaveBeenCalledWith(
        "areas",
        "Bereiche",
        "Areas",
        undo.author(),
      );
    });

    it("leaves the mapping on no", async () => {
      vi.mocked(ask).mockResolvedValue(false);
      tabs.savedHook?.(config);
      await settle();
      expect(ask).toHaveBeenCalled();
      expect(backend.renameRoleFolder).not.toHaveBeenCalled();
    });

    it("does not ask when the new folder exists or the old one is gone", async () => {
      vi.spyOn(backend, "pathExists").mockResolvedValue(true);
      tabs.savedHook?.(config);
      await settle();
      expect(ask).not.toHaveBeenCalled();
    });

    it("asks once for the path the typing ended on, not for a half-typed one", async () => {
      roles.reload.mockImplementationOnce(async () => {
        current = [{ role: "areas", path: "Bere" }];
      });
      tabs.savedHook?.(config);
      await vi.advanceTimersByTimeAsync(1000);
      tabs.savedHook?.(config);
      await settle();
      expect(ask).toHaveBeenCalledTimes(1);
      expect(vi.mocked(ask).mock.calls[0][0]).toContain("Bereiche");
      expect(backend.renameRoleFolder).toHaveBeenCalledWith(
        "areas",
        "Bereiche",
        "Areas",
        undo.author(),
      );
    });

    it("ignores the save of another file", () => {
      roles.reload.mockClear();
      tabs.savedHook?.("/v/a.md");
      expect(roles.reload).not.toHaveBeenCalled();
    });

    it("shows and logs a confirmed rename that fails", async () => {
      vi.spyOn(backend, "renameRoleFolder").mockRejectedValue("checkpoint failed");
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      tabs.savedHook?.(config);
      await settle();
      expect(tabs.notice()).toContain("checkpoint failed");
      expect(error).toHaveBeenCalled();
      expect(tabs.renameFileTabs).not.toHaveBeenCalled();
    });

    it("brings the tree and the tabs along after a rename the roles could not follow", async () => {
      vi.spyOn(backend, "renameRoleFolder").mockRejectedValue(
        "renamed, but the folder roles could not follow",
      );
      vi.spyOn(backend, "pathExists").mockResolvedValue(true);
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      await expect(ops.renameRoleFolder("areas", "Bereiche", "Areas")).rejects.toBeDefined();
      expect(tabs.renameFileTabs).toHaveBeenCalledWith("/v/Areas", "/v/Bereiche");
      expect(workspace.reloadTree).toHaveBeenCalled();
    });

    it("reports a target that exists and changes nothing", async () => {
      vi.spyOn(backend, "renameRoleFolder").mockRejectedValue("target-exists: Bereiche");
      await expect(ops.renameRoleFolder("areas", "Bereiche")).resolves.toBe("exists");
      expect(workspace.reloadTree).not.toHaveBeenCalled();
    });
  });
});
