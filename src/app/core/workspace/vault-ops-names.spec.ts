// @vitest-environment jsdom
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { backend } from "../file/backend";
import { BookmarksService } from "../bookmarks/bookmarks.service";
import { DocumentService } from "../file/document.service";
import { EditorService } from "../editor/editor.service";
import { LocalNoteService } from "../graph/local-note.service";
import { TabsService } from "../tabs/tabs.service";
import { FolderRolesService } from "./folder-roles.service";
import { VaultOpsService } from "./vault-ops.service";
import { VaultUndoService } from "./vault-undo.service";
import { WorkspaceService } from "./workspace.service";

const REFUSED = "cannot contain #, ^, [ or ]";

describe("VaultOpsService, names that break links (#1853)", () => {
  const author = { name: "A", email: "a@x" };
  let ops: VaultOpsService;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(backend, "listDir").mockResolvedValue([]);
    vi.spyOn(backend, "renamePath").mockResolvedValue({ value: [], operation: null });
    vi.spyOn(backend, "renameRoleFolder").mockResolvedValue({} as never);
    vi.spyOn(backend, "pathExists").mockResolvedValue(false);
    vi.spyOn(backend, "isDir").mockResolvedValue(false);
    vi.spyOn(backend, "relinkPreview").mockResolvedValue([]);
    vi.spyOn(backend, "trashPath").mockResolvedValue({ value: "/v/.trash/x", operation: null });
    vi.spyOn(backend, "lastVaultOperation").mockResolvedValue(null);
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
        { provide: VaultUndoService, useValue: { author: () => author, offer: vi.fn() } },
        {
          provide: FolderRolesService,
          useValue: { reload: vi.fn(), roles: () => [], deleteWarning: () => null },
        },
        {
          provide: TabsService,
          useValue: { flushFiles: vi.fn(), renameFileTabs: vi.fn(), closeFileTabs: vi.fn() },
        },
        { provide: LocalNoteService, useValue: { renamed: vi.fn() } },
      ],
    });
    ops = TestBed.inject(VaultOpsService);
  });

  it("refuses a new name for a note and a folder before it calls the backend", async () => {
    for (const from of ["/v/a.md", "/v/d"])
      await expect(ops.rename(from, "C# Notes")).rejects.toThrow(REFUSED);
    await expect(ops.relocate("/v/a.md", "/v/[a].md", vi.fn())).rejects.toThrow(REFUSED);
    expect(backend.relinkPreview).not.toHaveBeenCalled();
    expect(backend.renamePath).not.toHaveBeenCalled();
  });

  it("renames, moves and deletes an entry that has such a name already", async () => {
    await expect(ops.rename("/v/C#.md", "CSharp")).resolves.toBe("/v/CSharp.md");
    await expect(ops.rename("/v/C#.md", "C#")).resolves.toBe("/v/C#.md");
    await expect(ops.relocate("/v/C#.md", "/v/d/C#.md", vi.fn())).resolves.toBe(true);
    await expect(ops.move(["/v/C#.md", "/v/[x]"], "/v/d")).resolves.toEqual([
      "/v/d/C#.md",
      "/v/d/[x]",
    ]);
    await ops.trash("/v/C#.md");
    expect(backend.trashPath).toHaveBeenCalledWith("/v/C#.md", author);
  });

  it("refuses a new name for a role folder", async () => {
    await expect(ops.renameRoleFolder("areas", "C#/Areas", "Areas")).rejects.toThrow(REFUSED);
    expect(backend.renameRoleFolder).not.toHaveBeenCalled();
  });

  it("moves a role folder that has such a name already", async () => {
    await ops.renameRoleFolder("areas", "x/C#", "C#");
    expect(backend.renameRoleFolder).toHaveBeenCalled();
  });
});
