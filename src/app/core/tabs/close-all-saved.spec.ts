// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import type { EditorHandle } from "../editor/editor.service";
import { closeAllSaved, closeTabSaved } from "./close-all-saved";
import type { Tab } from "./tab";
import { ACTIVE_TAB_PROVIDERS, TabsService } from "./tabs.service";

const FILES: Record<string, string> = { "/v/a.md": "# A", "/v/b.md": "# B", "/v/c.md": "# C" };

/** An editor of `tab` whose text is written by `flush`, unless `fails`: then it stays dirty. */
function editorOf(tab: Tab, fails = false) {
  let dirty = true;
  const flush = vi.fn(async () => {
    if (!fails) dirty = false;
    tab.editor.unsaved.set(dirty);
  });
  tab.editor.handle = { flush, dirty: () => dirty, topLine: () => null } as unknown as EditorHandle;
  tab.editor.unsaved.set(true);
  return flush;
}

describe("closing tabs once their text is saved (#1667)", () => {
  let tabs: TabsService;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    window.matchMedia ??= (() => ({ matches: false, addEventListener: vi.fn() })) as never;
    invoke.mockReset().mockImplementation(async (cmd: string, args: { path: string }) => {
      if (cmd === "path_exists") return args.path in FILES;
      if (cmd === "read_text_file") return FILES[args.path];
      if (cmd === "find_wiki_root") return "/v";
      return undefined;
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [...ACTIVE_TAB_PROVIDERS] });
    tabs = TestBed.inject(TabsService);
  });

  /** The notes a, b and c, each in a tab of its own. */
  async function three(): Promise<Tab[]> {
    const empty = tabs.activeTab();
    for (const name of ["a", "b", "c"]) await tabs.openPinned(`/v/${name}.md`);
    tabs.closeTab(tabs.panes()[0].id, empty.id);
    return [...tabs.panes()[0].tabs];
  }
  const paths = () => tabs.panes().flatMap((p) => p.tabs.map((t) => t.doc.path()));

  it("close all writes a dirty tab first, then leaves one empty tab", async () => {
    const [, b] = await three();
    const flush = editorOf(b);

    expect(await closeAllSaved(tabs)).toBe(0);

    expect(flush).toHaveBeenCalledOnce();
    expect(paths()).toEqual([null]);
  });

  it("close all keeps the tab whose text cannot be written, and closes the others", async () => {
    const [, b] = await three();
    editorOf(b, true);

    expect(await closeAllSaved(tabs)).toBe(1);

    expect(paths()).toEqual(["/v/b.md"]);
    expect(tabs.activeTab()).toBe(b);
  });

  it("close all takes both panes", async () => {
    await three();
    await tabs.splitRight();
    expect(tabs.panes()).toHaveLength(2);

    expect(await closeAllSaved(tabs)).toBe(0);

    expect(tabs.panes()).toHaveLength(1);
    expect(paths()).toEqual([null]);
  });

  it("close writes the tab first and closes it", async () => {
    const [a, b] = await three();
    const flush = editorOf(a);

    expect(await closeTabSaved(tabs, tabs.panes()[0].id, a)).toBe(true);

    expect(flush).toHaveBeenCalledOnce();
    expect(paths()).toEqual(["/v/b.md", "/v/c.md"]);
    expect(b.doc.path()).toBe("/v/b.md");
  });

  it("close keeps a tab whose text cannot be written", async () => {
    const [a] = await three();
    editorOf(a, true);

    expect(await closeTabSaved(tabs, tabs.panes()[0].id, a)).toBe(false);

    expect(paths()).toEqual(["/v/a.md", "/v/b.md", "/v/c.md"]);
  });
});
