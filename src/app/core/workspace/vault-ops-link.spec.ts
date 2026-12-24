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
import { resolveWikilink } from "../markdown/wikilink-resolver";
import { TabsService } from "../tabs/tabs.service";
import { FolderRolesService } from "./folder-roles.service";
import { VaultOpsService } from "./vault-ops.service";
import { VaultUndoService } from "./vault-undo.service";
import { WorkspaceService } from "./workspace.service";

describe("VaultOpsService.createNoteForLink with the note of the link", () => {
  let ops: VaultOpsService;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(backend, "newNoteLocation").mockResolvedValue({ location: "folder", folder: "Inbox" });
    vi.spyOn(backend, "createDir").mockResolvedValue(undefined);
    vi.spyOn(backend, "createFile").mockResolvedValue(undefined);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: WorkspaceService,
          useValue: { vaultRoot: signal("/v"), reloadTree: async () => undefined },
        },
        {
          provide: DocumentService,
          useValue: { path: signal(null), open: async () => undefined },
        },
        { provide: EditorService, useValue: { editing: signal(false), handle: null } },
        { provide: BookmarksService, useValue: {} },
        { provide: VaultUndoService, useValue: {} },
        { provide: FolderRolesService, useValue: { reload: async () => undefined } },
        { provide: TabsService, useValue: {} },
        { provide: LocalNoteService, useValue: {} },
      ],
    });
    ops = TestBed.inject(VaultOpsService);
  });

  it.each([
    ["../New", "a/New.md"],
    ["./New", "a/b/New.md"],
    ["../../New", "New.md"],
  ])("creates %s where the link points, so that it resolves", async (target, created) => {
    vi.spyOn(backend, "newNoteLocation").mockResolvedValue({ location: "folder", folder: "Inbox" });
    await expect(ops.createNoteForLink(target, "/v/a/b/Note.md")).resolves.toBe(`/v/${created}`);
    expect(backend.createFile).toHaveBeenCalledWith(`/v/${created}`);
    expect(resolveWikilink(target, ["a/b/Note.md", created], "a/b/Note.md")).toBe(created);
  });

  it("creates nothing for a relative link that leaves the vault", async () => {
    const message = "The path is outside the vault";
    await expect(ops.createNoteForLink("../../../New", "/v/a/b/Note.md")).rejects.toThrow(message);
    await expect(ops.createNoteForLink("./New", "/other/Note.md")).rejects.toThrow(message);
    expect(backend.createFile).not.toHaveBeenCalled();
    expect(backend.createDir).not.toHaveBeenCalled();
  });

  it("creates a link without ./ or ../ as before, whatever note has it", async () => {
    vi.spyOn(backend, "newNoteLocation").mockResolvedValue({ location: "folder", folder: "Inbox" });
    const from = "/v/a/b/Note.md";
    await expect(ops.createNoteForLink("Idea", from)).resolves.toBe("/v/Inbox/Idea.md");
    await expect(ops.createNoteForLink("c/Deep", from)).resolves.toBe("/v/c/Deep.md");
  });
});
