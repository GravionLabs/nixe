// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { EditorService } from "../editor/editor.service";
import { backend } from "../file/backend";
import { DocumentService } from "../file/document.service";
import { IndexService } from "../index/index.service";
import { TabsService } from "../tabs/tabs.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { ConflictService } from "./conflict.service";
import { GitService } from "./git.service";

const pair = { original: "/v/Note.md", copy: "/v/Note (conflict 2026-11-16 mac).md" };

describe("ConflictService", () => {
  const path = signal<string | null>("/v/Note.md");
  const revision = signal(0);
  const open = vi.fn();
  const reloadTree = vi.fn();
  const flush = vi.fn();
  const write = vi.fn();
  const writeOver = vi.fn();
  const editing = signal(true);
  let service: ConflictService;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    path.set("/v/Note.md");
    editing.set(true);
    vi.restoreAllMocks();
    open.mockReset().mockResolvedValue(undefined);
    reloadTree.mockReset().mockResolvedValue(undefined);
    write.mockReset().mockResolvedValue(undefined);
    writeOver.mockReset().mockResolvedValue(undefined);
    flush.mockReset().mockResolvedValue(undefined);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: DocumentService, useValue: { path, open, write, writeOver } },
        { provide: EditorService, useValue: { handle: { flush }, editing } },
        { provide: IndexService, useValue: { revision } },
        { provide: WorkspaceService, useValue: { reloadTree } },
        { provide: TabsService, useValue: {} },
        { provide: GitService, useValue: {} },
      ],
    });
    vi.spyOn(backend, "conflictPair").mockResolvedValue(pair);
    service = TestBed.inject(ConflictService);
  });

  it("knows the pair of the open note and which half it is", async () => {
    await service.refresh();
    expect(service.pair()).toEqual(pair);
    expect(service.isCopy()).toBe(false);
    expect(service.other()).toBe(pair.copy);
    path.set(pair.copy);
    expect(service.isCopy()).toBe(true);
    expect(service.other()).toBe(pair.original);
  });

  it("has no pair for an ordinary note, no note or a failing backend", async () => {
    vi.spyOn(backend, "conflictPair").mockResolvedValue(null);
    await service.refresh();
    expect(service.pair()).toBeNull();
    path.set(null);
    await service.refresh();
    expect(service.pair()).toBeNull();
    vi.spyOn(backend, "conflictPair").mockRejectedValue(new Error("x"));
    await service.refresh("/v/a.md");
    expect(service.pair()).toBeNull();
  });

  it("opens the other half", async () => {
    await service.refresh();
    await service.openOther();
    expect(open).toHaveBeenCalledWith(pair.copy);
  });

  it("keeps a text: flushes, resolves, shows the original and reloads the tree", async () => {
    await service.refresh();
    const resolve = vi.spyOn(backend, "resolveConflict").mockResolvedValue(pair.original);
    vi.spyOn(backend, "conflictPair").mockResolvedValue(null);
    await service.keep("other");
    expect(flush).toHaveBeenCalled();
    expect(resolve).toHaveBeenCalledWith("/v/Note.md", "other");
    expect(editing()).toBe(false);
    expect(open).toHaveBeenCalledWith(pair.original, { addToHistory: false });
    expect(reloadTree).toHaveBeenCalled();
    expect(service.pair()).toBeNull();
  });

  it("does nothing without a pair", async () => {
    vi.spyOn(backend, "conflictPair").mockResolvedValue(null);
    await service.refresh();
    const resolve = vi.spyOn(backend, "resolveConflict");
    await service.keep("this");
    expect(resolve).not.toHaveBeenCalled();
  });

  it("opens a merge with both texts and cancel changes nothing", async () => {
    await service.refresh();
    const read = vi
      .spyOn(backend, "readTextFile")
      .mockImplementation(async (p) => (p === pair.original ? "a\n" : "b\n"));
    const resolve = vi.spyOn(backend, "resolveConflict");
    await service.startMerge();
    expect(flush).toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(2);
    expect(service.merging()).toEqual({ mine: "a\n", theirs: "b\n" });
    service.cancelMerge();
    expect(service.merging()).toBeNull();
    expect(write).not.toHaveBeenCalled();
    expect(writeOver).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
  });

  const texts = (original: string, copy: string) =>
    vi
      .spyOn(backend, "readTextFile")
      .mockImplementation(async (p) => (p === pair.original ? original : copy));

  it.each([
    ["the original", pair.original],
    ["the copy", pair.copy],
  ])("saves a merge started on %s: writes over the original it started with", async (_, opened) => {
    path.set(opened);
    await service.refresh();
    texts("a\n", "b\n");
    const resolve = vi.spyOn(backend, "resolveConflict").mockResolvedValue(pair.original);
    await service.startMerge();
    vi.spyOn(backend, "conflictPair").mockResolvedValue(null);
    await service.saveMerge("a\nb\n");
    expect(writeOver).toHaveBeenCalledWith(pair.original, "a\n", "a\nb\n");
    expect(write).not.toHaveBeenCalled();
    expect(resolve).toHaveBeenCalledWith(pair.original, "this");
    expect(service.merging()).toBeNull();
    expect(open).toHaveBeenCalledWith(pair.original, { addToHistory: false });
    expect(service.pair()).toBeNull();
  });

  it("changes nothing when the original changed while the merge was open", async () => {
    await service.refresh();
    let disk = "a\n";
    texts(disk, "b\n");
    const save = async (_: string, next: string, expected?: string) => {
      if (expected !== undefined && expected !== disk) throw new Error("changed");
      disk = next;
    };
    write.mockImplementation(save);
    writeOver.mockImplementation((p: string, read: string, next: string) => save(p, next, read));
    const resolve = vi.spyOn(backend, "resolveConflict").mockResolvedValue(pair.original);
    await service.startMerge();
    disk = "synced\n";
    await expect(service.saveMerge("a\nb\n")).rejects.toThrow("changed");
    expect(disk).toBe("synced\n");
    expect(resolve).not.toHaveBeenCalled();
    expect(service.merging()).toEqual({ mine: "a\n", theirs: "b\n" });
    expect(open).not.toHaveBeenCalled();
  });
});
