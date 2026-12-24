// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));

import { BookmarksService } from "../bookmarks/bookmarks.service";
import type { EditorHandle } from "../editor/editor.service";
import { backend } from "../file/backend";
import { LocalNoteService } from "../graph/local-note.service";
import { ACTIVE_TAB_PROVIDERS, TabsService, type Tab } from "../tabs/tabs.service";
import { FolderRolesService } from "./folder-roles.service";
import { VaultOpsService } from "./vault-ops.service";
import { VaultUndoService } from "./vault-undo.service";
import { WorkspaceService } from "./workspace.service";

/** `VaultOpsService.rename` and `trash` with the real tabs of both panes (#1595). */
describe("VaultOpsService with the tabs of both panes (#1595)", () => {
  let tabs: TabsService;
  let ops: VaultOpsService;
  let files: Set<string>;
  const order: string[] = [];

  /** An editor shown in a tab: its flush writes the pending text. */
  const shownEditor = (tab: Tab, name: string) => {
    tab.editor.handle = {
      topLine: () => 1,
      flush: async () => void order.push(`flush ${name}`),
    } as unknown as EditorHandle;
  };
  const historyPaths = (tab: Tab) => tab.doc.historyState().history.map((e) => e.path);

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    window.matchMedia ??= (() => ({ matches: false, addEventListener: vi.fn() })) as never;
    order.length = 0;
    files = new Set(["/v/a.md", "/v/c.md"]);
    vi.spyOn(backend, "readTextFile").mockImplementation(async (p) => {
      if (!files.has(p)) throw new Error("missing");
      return `# ${p}`;
    });
    vi.spyOn(backend, "findWikiRoot").mockResolvedValue("/v");
    vi.spyOn(backend, "watchFile").mockResolvedValue(undefined);
    vi.spyOn(backend, "pathExists").mockImplementation(async (p) => files.has(p));
    vi.spyOn(backend, "isDir").mockResolvedValue(false);
    vi.spyOn(backend, "relinkPreview").mockResolvedValue([]);
    vi.spyOn(backend, "renamePath").mockImplementation(async (from, to) => {
      order.push("rename");
      files.delete(from);
      files.add(to);
      return { value: [], operation: null };
    });
    vi.spyOn(backend, "trashPath").mockImplementation(async (p) => {
      order.push("trash");
      files.delete(p);
      return { value: "/v/.trash/a.md", operation: null };
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        ...ACTIVE_TAB_PROVIDERS,
        { provide: WorkspaceService, useValue: { vaultRoot: signal("/v"), reloadTree: vi.fn() } },
        { provide: BookmarksService, useValue: { relative: () => null, renamed: vi.fn() } },
        { provide: VaultUndoService, useValue: { author: () => undefined, offer: vi.fn() } },
        {
          provide: FolderRolesService,
          useValue: { reload: vi.fn(), roles: () => [], deleteWarning: () => null },
        },
        { provide: LocalNoteService, useValue: { renamed: vi.fn() } },
      ],
    });
    tabs = TestBed.inject(TabsService);
    ops = TestBed.inject(VaultOpsService);
  });

  /**
   * Left pane: `first` went from a.md to c.md (a.md is in its history), `inactive` shows a.md
   * behind it. Right pane: `right`, a copy of a.md. The focus is on `first`.
   */
  async function openA(): Promise<{ first: Tab; inactive: Tab; right: Tab }> {
    const first = tabs.activeTab();
    await first.doc.open("/v/a.md");
    await first.doc.open("/v/c.md");
    await tabs.openInNewTab("/v/a.md");
    const inactive = tabs.activeTab();
    await tabs.splitRight();
    const right = tabs.activeTab();
    tabs.activate(tabs.panes()[0].id, first.id);
    expect(tabs.activeTab()).toBe(first);
    return { first, inactive, right };
  }

  it("a renamed note is followed by its inactive tab, the right pane and every history entry", async () => {
    const { first, inactive, right } = await openA();

    await expect(ops.rename("/v/a.md", "b.md")).resolves.toBe("/v/b.md");

    expect(inactive.doc.path()).toBe("/v/b.md");
    expect(right.doc.path()).toBe("/v/b.md");
    expect(first.doc.path()).toBe("/v/c.md");
    expect(historyPaths(first)).toEqual(["/v/b.md", "/v/c.md"]);
    expect(historyPaths(inactive)).toEqual(["/v/b.md"]);
    expect(historyPaths(right)).toEqual(["/v/b.md"]);
    for (const tab of [inactive, right]) expect(tab.doc.missing()).toBe(false);
    // Nothing is read again: the moved note keeps its text.
    expect(backend.readTextFile).not.toHaveBeenCalledWith("/v/b.md");
  });

  it("the editor of the other pane writes its text before the note moves", async () => {
    const { right } = await openA();
    shownEditor(right, "right");

    await ops.rename("/v/a.md", "b.md");

    expect(order).toEqual(["flush right", "rename"]);
  });

  it("a trashed note empties its tabs in both panes after their editors wrote, and keeps the others", async () => {
    const { first, inactive, right } = await openA();
    shownEditor(right, "right");
    right.editor.editing.set(true);

    await ops.trash("/v/a.md");

    expect(order).toEqual(["flush right", "trash"]);
    expect(inactive.doc.path()).toBeNull();
    expect(right.doc.path()).toBeNull();
    expect(right.editor.editing()).toBe(false);
    expect(first.doc.path()).toBe("/v/c.md");
  });
});
