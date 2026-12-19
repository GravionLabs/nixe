// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import type { EditorHandle } from "../editor/editor.service";
import { ACTIVE_TAB_PROVIDERS, TabsService } from "./tabs.service";

const FILES = new Set(["/v/a.md", "/v/b.md", "/v/d/x.md"]);

describe("TabsService: the note tabs of a renamed or trashed file (#1595)", () => {
  let tabs: TabsService;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    window.matchMedia ??= (() => ({ matches: false, addEventListener: vi.fn() })) as never;
    invoke.mockReset().mockImplementation(async (cmd: string, args: { path: string }) => {
      if (cmd === "read_text_file") {
        if (!FILES.has(args.path)) throw new Error("missing");
        return `# ${args.path}`;
      }
      if (cmd === "path_exists") return true;
      if (cmd === "find_wiki_root") return "/v";
      return undefined;
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [...ACTIVE_TAB_PROVIDERS] });
    tabs = TestBed.inject(TabsService);
  });

  it("the note tabs of both panes and their histories follow a renamed folder", async () => {
    const first = tabs.activeTab();
    await first.doc.open("/v/d/x.md");
    await first.doc.open("/v/a.md");
    await tabs.openInNewTab("/v/d/x.md");
    const hidden = tabs.activeTab();
    await tabs.splitRight();
    const right = tabs.activeTab();
    tabs.activate(tabs.panes()[0].id, first.id);

    tabs.renameFileTabs("/v/d", "/v/e");

    expect([first, hidden, right].map((t) => t.doc.path())).toEqual([
      "/v/a.md",
      "/v/e/x.md",
      "/v/e/x.md",
    ]);
    expect(first.doc.historyState().history.map((e) => e.path)).toEqual(["/v/e/x.md", "/v/a.md"]);
  });

  it("the watcher follows the shown note, not a hidden one", async () => {
    await tabs.activeTab().doc.open("/v/d/x.md");
    await tabs.openInNewTab("/v/a.md");
    const watched = () =>
      invoke.mock.calls.filter(([cmd]) => cmd === "watch_file").map(([, args]) => args.path);
    const before = watched();

    tabs.renameFileTabs("/v/d", "/v/e");
    expect(watched()).toEqual(before);

    tabs.renameFileTabs("/v/a.md", "/v/c.md");
    expect(watched()).toEqual([...before, "/v/c.md"]);
  });

  it("empties the note tabs of a trashed file in both panes and keeps the others", async () => {
    const first = tabs.activeTab();
    await first.doc.open("/v/a.md");
    await tabs.openInNewTab("/v/b.md");
    const b = tabs.activeTab();
    b.editor.editing.set(true);
    await tabs.splitRight();
    const right = tabs.activeTab();

    expect(tabs.closeFileTabs(["/v/b.md"])).toEqual([b, right]);

    expect([first, b, right].map((t) => t.doc.path())).toEqual(["/v/a.md", null, null]);
    expect(b.editor.editing()).toBe(false);
    expect(tabs.closeFileTabs(["/v/none.md"])).toEqual([]);
  });

  it("writes the editors of the notes at or below a path only", async () => {
    const written: string[] = [];
    await tabs.activeTab().doc.open("/v/a.md");
    await tabs.openInNewTab("/v/b.md");
    for (const tab of tabs.panes()[0].tabs) {
      tab.editor.handle = {
        flush: async () => void written.push(tab.doc.path()!),
      } as unknown as EditorHandle;
    }
    await tabs.flushFiles("/v/b.md");
    expect(written).toEqual(["/v/b.md"]);
    await tabs.flushFiles("/v");
    expect(written).toEqual(["/v/b.md", "/v/a.md", "/v/b.md"]);
  });
});
