// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn() }));

import { BookmarksService } from "../bookmarks/bookmarks.service";
import { EditorService } from "../editor/editor.service";
import { backend } from "../file/backend";
import { DocumentService } from "../file/document.service";
import { LocalNoteService } from "../graph/local-note.service";
import { TabsService } from "../tabs/tabs.service";
import { FolderRolesService } from "./folder-roles.service";
import { VaultOpsService } from "./vault-ops.service";
import { VaultUndoService } from "./vault-undo.service";
import { WorkspaceService } from "./workspace.service";

describe("VaultOpsService Undo (#1842)", () => {
  const undo = { author: () => undefined, offer: vi.fn() };
  const tabs = {
    flushFiles: vi.fn(),
    renameFileTabs: vi.fn(),
    closeFileTabs: vi.fn(),
    notice: signal<string | null>(null),
    savedHook: null,
  };
  const commit = (id: string) => ({ id, kind: "rename", message: `rename: ${id}` });
  const renamed = (id: string | null) => ({ value: [], operation: id ? commit(id) : null });
  const offered = () => undo.offer.mock.calls.map(([op]) => (op as { id: string } | null)?.id);
  let ops: VaultOpsService;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    undo.offer.mockReset();
    vi.spyOn(backend, "listDir").mockResolvedValue([]);
    vi.spyOn(backend, "pathExists").mockResolvedValue(false);
    vi.spyOn(backend, "isDir").mockResolvedValue(false);
    vi.spyOn(backend, "relinkPreview").mockResolvedValue([]);
    vi.spyOn(backend, "renamePath").mockResolvedValue(renamed(null));
    vi.spyOn(backend, "lastVaultOperation").mockResolvedValue(commit("older"));
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: WorkspaceService,
          useValue: { vaultRoot: signal("/v"), reloadTree: vi.fn() },
        },
        { provide: DocumentService, useValue: { path: signal(null) } },
        { provide: EditorService, useValue: { handle: null } },
        { provide: BookmarksService, useValue: { relative: () => null } },
        { provide: VaultUndoService, useValue: undo },
        {
          provide: FolderRolesService,
          useValue: { reload: vi.fn(), deleteWarning: () => null },
        },
        { provide: TabsService, useValue: tabs },
        { provide: LocalNoteService, useValue: { renamed: vi.fn() } },
      ],
    });
    ops = TestBed.inject(VaultOpsService);
  });

  it("offers the operation of a rename, a move, a delete and a dissolve", async () => {
    vi.mocked(backend.renamePath)
      .mockResolvedValueOnce(renamed("r"))
      .mockResolvedValueOnce(renamed("m"))
      .mockResolvedValueOnce(renamed("l"));
    vi.spyOn(backend, "trashPath").mockResolvedValue({ value: "t", operation: commit("t") });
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
    expect(undo.offer.mock.calls).toEqual([[null], [null]]);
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
    expect(undo.offer.mock.calls).toEqual([[null], [null]]);
  });
});
