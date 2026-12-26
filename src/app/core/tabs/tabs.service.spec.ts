// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { Component, inject } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { NgComponentOutlet } from "@angular/common";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import type { Mock } from "vitest";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { HighlightsService } from "../highlights/highlights.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { EditorService } from "../editor/editor.service";
import { PdfFile } from "../pdf/pdf-file";
import { PdfService } from "../pdf/pdf.service";
import { DocumentService } from "../file/document.service";
import { SettingsService } from "../settings/settings.service";
import { MAX_TABS } from "./layout";
import { BaseSourceService } from "../editor/base-source.service";
import { MobileDrawerService } from "../shell/mobile-drawer.service";
import { ACTIVE_TAB_PROVIDERS, TabsService } from "./tabs.service";

const START: Record<string, string> = { "/v/a.md": "# A", "/v/b.md": "# B", "/v/c.md": "# C" };
let FILES: Record<string, string>;

describe("TabsService", () => {
  let tabs: TabsService;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    // The settings read the color scheme.
    window.matchMedia ??= (() => ({ matches: false, addEventListener: vi.fn() })) as never;
    invoke.mockReset();
    FILES = { ...START };
    invoke.mockImplementation(async (cmd: string, args: { path: string }) => {
      if (cmd === "path_exists") return args.path in FILES;
      if (cmd === "read_text_file") {
        if (!(args.path in FILES)) throw new Error("missing");
        return FILES[args.path];
      }
      if (cmd === "find_wiki_root") return "/v";
      if (cmd === "is_utf8_file") return true;
      if (cmd === "download_epub") {
        if (!String(args.url).startsWith("https://")) throw "only https URLs are downloaded";
        return "/data/books/sample-1.epub";
      }
      if (cmd === "read_epub") {
        if (!/sample(-1)?\.epub$/.test(args.path)) throw "outside the open roots and the vault";
        return [...readFileSync("fixtures/books/sample.epub")];
      }
      return undefined;
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [...ACTIVE_TAB_PROVIDERS] });
    tabs = TestBed.inject(TabsService);
  });

  const shown = () => tabs.activeTab().doc.path();
  const answer = (highlight: unknown) => {
    const before = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, args: { path: string }) =>
      cmd === "highlight_get" ? highlight : before(cmd, args),
    );
  };
  const notice = () => TestBed.inject(HighlightsService).notice()?.text;

  it("starts with one empty tab", () => {
    expect(tabs.panes().length).toBe(1);
    expect(tabs.panes()[0].tabs.length).toBe(1);
    expect(shown()).toBeNull();
    expect(tabs.showWorkspace()).toBe(false);
  });

  it("opens a note in a new tab and keeps the other tab's note", async () => {
    await tabs.activeTab().doc.open("/v/a.md");
    await tabs.openInNewTab("/v/b.md");
    expect(tabs.panes()[0].tabs.map((t) => t.doc.path())).toEqual(["/v/a.md", "/v/b.md"]);
    expect(shown()).toBe("/v/b.md");
  });

  it("closes the drawer when a note is chosen, also the one that is already open", async () => {
    const drawer = TestBed.inject(MobileDrawerService);
    await tabs.openPreview("/v/a.md");
    drawer.open();
    await tabs.openPreview("/v/a.md", { line: 3 });
    expect(drawer.visible()).toBe(false);
    drawer.open();
    await tabs.openPinned("/v/a.md");
    expect(drawer.visible()).toBe(false);
    drawer.open();
    await expect(tabs.openPreview("/v/missing.md")).rejects.toThrow("missing");
    expect(drawer.visible()).toBe(true);
  });

  it("closes the drawer when a book or a base file is chosen", async () => {
    const drawer = TestBed.inject(MobileDrawerService);
    drawer.open();
    await tabs.openEpub("/v/Books/sample.epub");
    expect(drawer.visible()).toBe(false);
    drawer.open();
    tabs.openBase("/v/Library.base");
    expect(drawer.visible()).toBe(false);
  });

  it("drops the new tab again when the note cannot be opened", async () => {
    await tabs.activeTab().doc.open("/v/a.md");
    await expect(tabs.openInNewTab("/v/missing.md")).rejects.toThrow("missing");
    expect(tabs.panes()[0].tabs.length).toBe(1);
    expect(shown()).toBe("/v/a.md");
  });

  it("gives every tab its own history and mode", async () => {
    const first = tabs.activeTab();
    await first.doc.open("/v/a.md");
    await first.doc.open("/v/b.md");
    await tabs.openInNewTab("/v/c.md");
    const second = tabs.activeTab();
    second.editor.editing.set(true);
    expect(first.doc.canGoBack()).toBe(true);
    expect(second.doc.canGoBack()).toBe(false);
    expect(first.editor.editing()).toBe(false);
    await first.doc.back();
    expect(first.doc.path()).toBe("/v/a.md");
    expect(second.doc.path()).toBe("/v/c.md");
  });

  it("makes the app-wide services follow the shown tab", async () => {
    const doc = TestBed.inject(DocumentService);
    const editor = TestBed.inject(EditorService);
    await doc.open("/v/a.md");
    await tabs.openInNewTab("/v/b.md");
    expect(doc.path()).toBe("/v/b.md");
    editor.editing.set(true);
    expect(tabs.activeTab().editor.editing()).toBe(true);
    tabs.activate(tabs.focusedPane().id, tabs.panes()[0].tabs[0].id);
    expect(doc.path()).toBe("/v/a.md");
    expect(editor.editing()).toBe(false);
    expect(doc.canGoForward()).toBe(false);
  });

  it("closes the shown tab and shows its neighbour", async () => {
    await tabs.activeTab().doc.open("/v/a.md");
    await tabs.openInNewTab("/v/b.md");
    await tabs.openInNewTab("/v/c.md");
    expect(tabs.closeTab()).toBe(true);
    expect(shown()).toBe("/v/b.md");
    const pane = tabs.focusedPane();
    expect(tabs.closeTab(pane.id, pane.tabs[0].id)).toBe(true);
    expect(shown()).toBe("/v/b.md");
    expect(tabs.panes()[0].tabs.length).toBe(1);
  });

  it("leaves an empty tab when the last one closes, and reports there is nothing left to close", async () => {
    await tabs.activeTab().doc.open("/v/a.md");
    expect(tabs.closeTab()).toBe(true);
    expect(shown()).toBeNull();
    expect(tabs.closeTab()).toBe(false);
  });

  describe("closing several tabs", () => {
    const paths = () => tabs.panes().map((p) => p.tabs.map((t) => t.doc.path()));
    /** Three notes in one pane; the last one is shown. */
    async function three() {
      await tabs.activeTab().doc.open("/v/a.md");
      await tabs.openInNewTab("/v/b.md");
      await tabs.openInNewTab("/v/c.md");
      const pane = tabs.focusedPane();
      return { pane, ids: pane.tabs.map((t) => t.id) };
    }

    it("closes every other tab and shows the chosen one", async () => {
      const { pane, ids } = await three();
      expect(tabs.closeOthers(pane.id, ids[1])).toBe(true);
      expect(paths()).toEqual([["/v/b.md"]]);
      expect(shown()).toBe("/v/b.md");
    });

    it("closes every tab after the chosen one and shows it when the shown tab is gone", async () => {
      const { pane, ids } = await three();
      expect(tabs.closeToTheRight(pane.id, ids[0])).toBe(true);
      expect(paths()).toEqual([["/v/a.md"]]);
      expect(shown()).toBe("/v/a.md");
    });

    it("keeps the shown tab when it is not right of the chosen one", async () => {
      const { pane, ids } = await three();
      tabs.activate(pane.id, ids[0]);
      expect(tabs.closeToTheRight(pane.id, ids[1])).toBe(true);
      expect(paths()).toEqual([["/v/a.md", "/v/b.md"]]);
      expect(shown()).toBe("/v/a.md");
    });

    it("closes all tabs of the only pane and keeps one empty tab", async () => {
      const { pane, ids } = await three();
      expect(tabs.closeAll(pane.id)).toBe(true);
      expect(paths()).toEqual([[null]]);
      expect(ids).not.toContain(tabs.activeTab().id);
      expect(tabs.showWorkspace()).toBe(false);
    });

    it("removes the second pane with all its tabs and focuses the first one", async () => {
      await tabs.activeTab().doc.open("/v/a.md");
      await tabs.splitRight();
      await tabs.openInNewTab("/v/b.md");
      expect(tabs.closeAll()).toBe(true);
      expect(paths()).toEqual([["/v/a.md"]]);
      expect(tabs.focusedPane().id).toBe(tabs.panes()[0].id);
    });

    it("removes the first pane with all its tabs and keeps the second one", async () => {
      await tabs.activeTab().doc.open("/v/a.md");
      await tabs.splitRight();
      await tabs.openInNewTab("/v/b.md");
      const [left, right] = tabs.panes();
      expect(tabs.closeAll(left.id)).toBe(true);
      expect(tabs.panes().map((p) => p.id)).toEqual([right.id]);
      expect(paths()).toEqual([["/v/a.md", "/v/b.md"]]);
    });

    it("leaves the other pane untouched", async () => {
      await tabs.activeTab().doc.open("/v/a.md");
      await tabs.openInNewTab("/v/b.md");
      await tabs.splitRight();
      await tabs.openInNewTab("/v/c.md");
      const right = tabs.panes()[1];
      tabs.closeOthers(right.id, right.tabs[1].id);
      expect(paths()).toEqual([["/v/a.md", "/v/b.md"], ["/v/c.md"]]);
      tabs.focusPane(tabs.panes()[0].id);
      tabs.closeToTheRight(tabs.panes()[0].id, tabs.panes()[0].tabs[0].id);
      expect(paths()).toEqual([["/v/a.md"], ["/v/c.md"]]);
    });

    it("acts on the shown tab of the focused pane by default", async () => {
      const { pane, ids } = await three();
      tabs.activate(pane.id, ids[1]);
      expect(tabs.closeToTheRight()).toBe(true);
      expect(paths()).toEqual([["/v/a.md", "/v/b.md"]]);
      expect(tabs.closeOthers()).toBe(true);
      expect(paths()).toEqual([["/v/b.md"]]);
    });

    it("watches the note that is shown afterwards", async () => {
      const { pane, ids } = await three();
      invoke.mockClear();
      tabs.closeOthers(pane.id, ids[0]);
      expect(invoke).toHaveBeenCalledWith("watch_file", { path: "/v/a.md" });
    });

    it("says what there is to close", async () => {
      const { pane, ids } = await three();
      const can = (id: number) =>
        (["others", "right", "all"] as const).map((scope) => tabs.canClose(scope, pane.id, id));
      expect(can(ids[0])).toEqual([true, true, true]);
      expect(can(ids[2])).toEqual([true, false, true]);
      tabs.closeOthers(pane.id, ids[0]);
      expect(can(ids[0])).toEqual([false, false, true]);
    });

    it("has nothing to close with a single empty tab", () => {
      const only = tabs.activeTab();
      expect(tabs.canClose("others")).toBe(false);
      expect(tabs.canClose("right")).toBe(false);
      expect(tabs.canClose("all")).toBe(false);
      expect(tabs.closeOthers()).toBe(false);
      expect(tabs.closeToTheRight()).toBe(false);
      expect(tabs.closeAll()).toBe(false);
      expect(tabs.activeTab()).toBe(only);
    });

    it("can close the single empty tab of a second pane", async () => {
      await tabs.splitRight();
      expect(tabs.canClose("all")).toBe(true);
      expect(tabs.closeAll()).toBe(true);
      expect(tabs.split()).toBe(false);
    });

    it("ignores a pane or a tab that does not exist", async () => {
      const { pane } = await three();
      expect(tabs.canClose("all", 999)).toBe(false);
      expect(tabs.canClose("others", pane.id, 999)).toBe(false);
      expect(tabs.closeAll(999)).toBe(false);
      expect(tabs.closeOthers(pane.id, 999)).toBe(false);
      expect(tabs.closeToTheRight(999)).toBe(false);
      expect(paths()).toEqual([["/v/a.md", "/v/b.md", "/v/c.md"]]);
    });
  });

  it("cycles through the tabs and wraps around", async () => {
    await tabs.activeTab().doc.open("/v/a.md");
    await tabs.openInNewTab("/v/b.md");
    await tabs.openInNewTab("/v/c.md");
    tabs.cycle(1);
    expect(shown()).toBe("/v/a.md");
    tabs.cycle(-1);
    expect(shown()).toBe("/v/c.md");
    tabs.cycle(-1);
    expect(shown()).toBe("/v/b.md");
  });

  it("keeps the scroll position of a tab it leaves", async () => {
    const first = tabs.activeTab();
    await first.doc.open("/v/a.md");
    first.viewer = { topLine: () => 42, openFind: vi.fn() };
    tabs.newTab();
    expect(first.scrollLine).toBe(42);
    expect(first.doc.pendingLine()).toBe(42);
  });

  it("writes typed text before a split copies the note", async () => {
    await tabs.activeTab().doc.open("/v/a.md");
    const flush = vi.fn().mockResolvedValue(undefined);
    tabs.activeTab().editor.handle = { flush, topLine: () => 1 } as never;
    await tabs.splitRight();
    expect(flush).toHaveBeenCalled();
  });

  describe("split", () => {
    it("shows a copy of the tab to the right and focuses it", async () => {
      const left = tabs.activeTab();
      await left.doc.open("/v/a.md");
      await left.doc.open("/v/b.md");
      left.editor.editing.set(true);
      await tabs.splitRight();
      expect(tabs.split()).toBe(true);
      expect(tabs.panes().map((p) => p.tabs.map((t) => t.doc.path()))).toEqual([
        ["/v/b.md"],
        ["/v/b.md"],
      ]);
      const right = tabs.activeTab();
      expect(right).not.toBe(left);
      expect(right.editor.editing()).toBe(true);
      expect(right.doc.canGoBack()).toBe(true);
    });

    it("follows the focus with the app-wide services", async () => {
      const doc = TestBed.inject(DocumentService);
      await doc.open("/v/a.md");
      await tabs.splitRight();
      await doc.open("/v/b.md");
      expect(tabs.panes()[0].tabs[0].doc.path()).toBe("/v/a.md");
      tabs.focusPane(tabs.panes()[0].id);
      expect(doc.path()).toBe("/v/a.md");
      tabs.focusNextPane();
      expect(doc.path()).toBe("/v/b.md");
    });

    it("watches the note of the focused pane", async () => {
      await tabs.activeTab().doc.open("/v/a.md");
      await tabs.splitRight();
      await tabs.activeTab().doc.open("/v/b.md");
      invoke.mockClear();
      tabs.focusPane(tabs.panes()[0].id);
      expect(invoke).toHaveBeenCalledWith("watch_file", { path: "/v/a.md" });
    });

    it("closes the right pane with its last tab", async () => {
      await tabs.activeTab().doc.open("/v/a.md");
      await tabs.splitRight();
      expect(tabs.closeTab()).toBe(true);
      expect(tabs.split()).toBe(false);
      expect(shown()).toBe("/v/a.md");
    });

    it("merges the panes again", async () => {
      await tabs.activeTab().doc.open("/v/a.md");
      await tabs.splitRight();
      tabs.unsplit();
      expect(tabs.split()).toBe(false);
      expect(tabs.panes()[0].tabs.length).toBe(2);
    });

    it("keeps the divider inside its limits", () => {
      tabs.setRatio(0.01);
      expect(tabs.ratio()).toBe(0.15);
      tabs.setRatio(0.99);
      expect(tabs.ratio()).toBe(0.85);
      tabs.setRatio(Number.NaN);
      expect(tabs.ratio()).toBe(0.5);
    });
  });

  it("tells the saved hook about a write in any tab, also one opened after it was set (#1092)", async () => {
    const saved = vi.fn();
    tabs.savedHook = saved;
    await tabs.activeTab().doc.open("/v/a.md");
    await tabs.openInNewTab("/v/b.md");
    const [first, second] = tabs.panes()[0].tabs;
    await second.doc.write("/v/b.md", "# B saved");
    await first.doc.write("/v/a.md", "# A saved");
    expect(saved.mock.calls).toEqual([["/v/b.md"], ["/v/a.md"]]);
  });

  describe("the same note in two panes", () => {
    it("shows typing of one pane in the other", async () => {
      await tabs.activeTab().doc.open("/v/a.md");
      await tabs.splitRight();
      const [left, right] = tabs.panes().map((p) => p.tabs[0]);
      const remote = vi.fn();
      right.doc.remoteHook = remote;
      left.doc.typed("/v/a.md", "# A typed");
      expect(right.doc.content()).toBe("# A typed");
      expect(remote).toHaveBeenCalledWith("# A typed", false);
      expect(left.doc.content()).toBe("# A");
    });

    it("tells the other pane that a save is its own write", async () => {
      await tabs.activeTab().doc.open("/v/a.md");
      await tabs.splitRight();
      const [left, right] = tabs.panes().map((p) => p.tabs[0]);
      const remote = vi.fn();
      right.doc.remoteHook = remote;
      await left.doc.write("/v/a.md", "# A saved");
      expect(right.doc.content()).toBe("# A saved");
      expect(remote).toHaveBeenCalledWith("# A saved", true);
    });

    it("does not touch a pane that shows another note", async () => {
      await tabs.activeTab().doc.open("/v/a.md");
      await tabs.splitRight();
      const [left, right] = tabs.panes().map((p) => p.tabs[0]);
      await right.doc.open("/v/b.md");
      left.doc.typed("/v/a.md", "changed");
      expect(right.doc.content()).toBe("# B");
    });

    it("gives a modify of the vault watcher to every tab of the note, shown or hidden (#1594)", async () => {
      await tabs.activeTab().doc.open("/v/a.md");
      await tabs.splitRight();
      await tabs.openInNewTab("/v/b.md");
      const [[left], [hidden, other]] = tabs.panes().map((p) => p.tabs);
      const editor = (left.doc.editorHook = vi.fn());
      FILES["/v/a.md"] = "# A on disk";
      FILES["/v/b.md"] = "# B on disk";
      await tabs.onVaultChanged("/v", [
        { path: "a.md", kind: "modify" },
        { path: "b.md", kind: "create" },
      ]);
      expect(editor).toHaveBeenCalledWith("/v/a.md", "# A on disk");
      expect(hidden.doc.content()).toBe("# A on disk");
      expect(other.doc.content()).toBe("# B");
    });
  });

  describe("a rescan of the vault (#1972)", () => {
    it("reads every tab of a file in the vault again", async () => {
      await tabs.activeTab().doc.open("/v/a.md");
      await tabs.openInNewTab("/v/b.md");
      const [first, second] = tabs.panes()[0].tabs;
      FILES["/v/a.md"] = "# A on disk";
      FILES["/v/b.md"] = "# B on disk";
      await tabs.onVaultRescanned("/v");
      expect(first.doc.content()).toBe("# A on disk");
      expect(second.doc.content()).toBe("# B on disk");
    });

    it("leaves a file outside the vault alone", async () => {
      await tabs.activeTab().doc.open("/v/a.md");
      FILES["/v/a.md"] = "# A on disk";
      await tabs.onVaultRescanned("/other");
      expect(tabs.activeTab().doc.content()).not.toBe("# A on disk");
    });
  });

  describe("a note that changed on disk while its tab was hidden (#1594)", () => {
    it.each([true, false])("shows the new text when activated (event: %s)", async (event) => {
      const first = tabs.activeTab();
      await first.doc.open("/v/a.md");
      await tabs.openInNewTab("/v/b.md");
      FILES["/v/a.md"] = "# A on disk";
      if (event) await tabs.onVaultChanged("/v", [{ path: "a.md", kind: "modify" }]);
      tabs.activate(tabs.panes()[0].id, first.id);
      await vi.waitFor(() => expect(first.doc.content()).toBe("# A on disk"));
    });
  });

  describe("missing file", () => {
    it("is tracked per tab and cleared when the file returns", async () => {
      await tabs.activeTab().doc.open("/v/a.md");
      await tabs.splitRight();
      const [left, right] = tabs.panes().map((p) => p.tabs[0]);
      await right.doc.open("/v/b.md");
      delete FILES["/v/a.md"];
      await tabs.onExternalChange("/v/a.md");
      expect(left.doc.missing()).toBe(true);
      expect(right.doc.missing()).toBe(false);
      FILES["/v/a.md"] = "# A";
      await tabs.onExternalChange("/v/a.md");
      expect(left.doc.missing()).toBe(false);
    });
  });

  describe("missing file on activation", () => {
    it("marks and clears the state of a tab that was not watched", async () => {
      const first = tabs.activeTab();
      await first.doc.open("/v/a.md");
      tabs.newTab();
      await tabs.activeTab().doc.open("/v/b.md");
      let exists = false;
      invoke.mockImplementation(async (cmd: string) =>
        cmd === "path_exists" ? exists : undefined,
      );
      const pane = tabs.panes()[0];
      tabs.activate(pane.id, pane.tabs[0].id);
      await vi.waitFor(() => expect(first.doc.missing()).toBe(true));
      exists = true;
      tabs.activate(pane.id, pane.tabs[1].id);
      tabs.activate(pane.id, pane.tabs[0].id);
      await vi.waitFor(() => expect(first.doc.missing()).toBe(false));
    });
  });

  describe("restoring", () => {
    async function laidOut() {
      const first = tabs.activeTab();
      await first.doc.open("/v/a.md");
      await first.doc.open("/v/b.md");
      await tabs.openInNewTab("/v/c.md");
      tabs.activeTab().editor.editing.set(true);
      await tabs.splitRight();
      tabs.setRatio(0.3);
      return tabs.snapshot();
    }

    it("describes the tabs, the split and the divider", async () => {
      const layout = await laidOut();
      expect(layout.panes.length).toBe(2);
      expect(layout.panes[0].tabs.map((t) => t.path)).toEqual(["/v/b.md", "/v/c.md"]);
      expect(layout.panes[0].tabs[0]).toMatchObject({
        history: [
          { path: "/v/a.md", line: null, anchor: null },
          { path: "/v/b.md", line: null, anchor: null },
        ],
        index: 1,
        editing: false,
      });
      expect(layout.panes[0].tabs[1].editing).toBe(true);
      expect(layout.focused).toBe(1);
      expect(layout.ratio).toBe(0.3);
    });

    it("brings back tabs, history, mode, split and focus", async () => {
      const layout = await laidOut();
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [...ACTIVE_TAB_PROVIDERS] });
      tabs = TestBed.inject(TabsService);
      expect(await tabs.restore(layout)).toBe(true);
      expect(tabs.split()).toBe(true);
      expect(tabs.ratio()).toBe(0.3);
      expect(tabs.focusedPane().id).toBe(tabs.panes()[1].id);
      const [left, right] = tabs.panes();
      expect(left.tabs.map((t) => t.doc.path())).toEqual(["/v/b.md", "/v/c.md"]);
      expect(left.tabs[0].doc.canGoBack()).toBe(true);
      expect(left.tabs[1].editor.editing()).toBe(true);
      expect(right.tabs[0].doc.path()).toBe("/v/c.md");
      expect(right.tabs[0].editor.editing()).toBe(true);
    });

    it("leaves out notes that are gone", async () => {
      const layout = await laidOut();
      layout.panes[0].tabs[0].path = "/v/gone.md";
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [...ACTIVE_TAB_PROVIDERS] });
      tabs = TestBed.inject(TabsService);
      expect(await tabs.restore(layout)).toBe(true);
      expect(tabs.panes()[0].tabs.map((t) => t.doc.path())).toEqual(["/v/c.md"]);
    });

    it("does not apply a layout without a readable note", async () => {
      const layout = await laidOut();
      for (const pane of layout.panes) for (const tab of pane.tabs) tab.path = "/v/gone.md";
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [...ACTIVE_TAB_PROVIDERS] });
      tabs = TestBed.inject(TabsService);
      expect(await tabs.restore(layout)).toBe(false);
      expect(tabs.panes().length).toBe(1);
    });
  });

  describe("tabs that are not a note", () => {
    it("opens a view as a tab of its own", async () => {
      await TestBed.inject(DocumentService).open("/v/a.md");
      const tab = tabs.openView("settings");
      expect(tabs.panes()[0].tabs.length).toBe(2);
      expect(tabs.activeTab()).toBe(tab);
      expect(tab.view()).toBe("settings");
      expect(tab.doc.path()).toBeNull();
      expect(tab.doc.historyState().history).toEqual([]);
    });

    it("shows the workspace for a view alone", () => {
      tabs.openView("health");
      expect(tabs.showWorkspace()).toBe(true);
    });

    it("focuses the view that is open instead of opening a second one", async () => {
      const first = tabs.openView("settings");
      await tabs.openInNewTab("/v/a.md");
      expect(tabs.openView("settings")).toBe(first);
      expect(tabs.activeTab()).toBe(first);
      expect(tabs.panes()[0].tabs.filter((t) => t.view() === "settings").length).toBe(1);
      tabs.openView("health");
      expect(tabs.panes()[0].tabs.map((t) => t.view())).toEqual([null, "settings", null, "health"]);
    });

    it("finds the view in the other pane", async () => {
      await tabs.openInNewTab("/v/a.md");
      await tabs.splitRight();
      const [left, right] = tabs.panes();
      const view = tabs.openView("settings");
      expect(tabs.panes()[1].tabs).toContain(view);
      tabs.activate(left.id, left.tabs[0].id);
      expect(tabs.openView("settings")).toBe(view);
      expect(tabs.focusedPane().id).toBe(right.id);
    });

    it("does not store a compare view: the tab comes back empty", async () => {
      await TestBed.inject(DocumentService).open("/v/a.md");
      const tab = tabs.newTab();
      tab.compare.set({
        path: "a.md",
        title: "a",
        oldLabel: "Last sync",
        newLabel: "Now",
        oldText: "x",
        newText: "y",
      });
      tab.view.set("compare");
      expect(tabs.showWorkspace()).toBe(true);
      const layout = tabs.snapshot();
      expect(layout.panes[0].tabs[1]).toMatchObject({ view: null, path: null });
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [...ACTIVE_TAB_PROVIDERS] });
      tabs = TestBed.inject(TabsService);
      expect(await tabs.restore(layout)).toBe(true);
      expect(tabs.panes()[0].tabs.map((t) => t.view())).toEqual([null, null]);
    });

    it("does not store the log view, and a second open focuses the first", async () => {
      const first = tabs.openView("log");
      expect(tabs.openView("log")).toBe(first);
      expect(tabs.snapshot().panes[0].tabs.every((t) => t.view === null)).toBe(true);
    });

    it("closes, and the last tab of all becomes an empty tab", () => {
      const view = tabs.openView("settings");
      expect(tabs.closeTab(tabs.focusedPane().id, view.id)).toBe(true);
      expect(tabs.panes()[0].tabs.length).toBe(1);
      const only = tabs.openView("settings");
      tabs.closeTab(tabs.focusedPane().id, tabs.panes()[0].tabs[0].id);
      expect(tabs.panes()[0].tabs).toEqual([only]);
      expect(tabs.closeTab(tabs.focusedPane().id, only.id)).toBe(true);
      expect(tabs.activeTab().view()).toBeNull();
      expect(tabs.showWorkspace()).toBe(false);
    });

    it("is stored with the layout, not in the note history, and restored", async () => {
      await TestBed.inject(DocumentService).open("/v/a.md");
      tabs.openView("health");
      const layout = tabs.snapshot();
      expect(layout.panes[0].tabs.map((t) => [t.view, t.path, t.history])).toEqual([
        [null, "/v/a.md", [{ path: "/v/a.md", line: null, anchor: null }]],
        ["health", null, []],
      ]);

      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [...ACTIVE_TAB_PROVIDERS] });
      tabs = TestBed.inject(TabsService);
      expect(await tabs.restore(JSON.parse(JSON.stringify(layout)))).toBe(true);
      const restored = tabs.panes()[0];
      expect(restored.tabs.map((t) => t.view())).toEqual([null, "health"]);
      expect(tabs.activeTab().view()).toBe("health");
    });

    it("restores a layout that holds only a view", async () => {
      tabs.openView("settings");
      const layout = JSON.parse(JSON.stringify(tabs.snapshot()));
      layout.panes[0].tabs = layout.panes[0].tabs.filter(
        (t: { view: string | null }) => t.view !== null,
      );
      layout.panes[0].active = 0;
      expect(await tabs.restore(layout)).toBe(true);
      expect(tabs.activeTab().view()).toBe("settings");
    });
  });

  describe("moving tabs", () => {
    it("reorders inside a pane", async () => {
      await tabs.openInNewTab("/v/a.md");
      await tabs.openInNewTab("/v/b.md");
      const ids = tabs.panes()[0].tabs.map((t) => t.id);
      tabs.moveTab(tabs.panes()[0].id, 0, 2);
      expect(tabs.panes()[0].tabs.map((t) => t.id)).toEqual([ids[1], ids[2], ids[0]]);
      tabs.moveTab(tabs.panes()[0].id, 5, 0);
      expect(tabs.panes()[0].tabs.map((t) => t.id)).toEqual([ids[1], ids[2], ids[0]]);
    });

    it("moves a tab into the other pane and drops a pane that is left empty", async () => {
      await tabs.openInNewTab("/v/a.md");
      await tabs.splitRight();
      const [left, right] = tabs.panes();
      const moving = left.tabs[1];
      tabs.moveTabToPane(left.id, moving.id, right.id, 0);
      expect(tabs.panes()[1].tabs[0]).toBe(moving);
      expect(tabs.panes()[1].activeId).toBe(moving.id);
      expect(tabs.focusedPane().id).toBe(right.id);
      for (const t of tabs.panes()[0].tabs) tabs.moveTabToPane(left.id, t.id, right.id, 0);
      expect(tabs.panes().length).toBe(1);
    });
  });

  describe("passage link into a note (#827)", () => {
    const ID = "20261202T101500Z-0a1b2c";

    it("opens the note in the reading view with the passage as its anchor", async () => {
      await tabs.openPreview("/v/a.md", { anchor: `highlight=${ID}` });
      const tab = tabs.activeTab();
      expect(tab.editor.reading()).toBe(true);
      expect(tab.doc.pendingAnchor()).toBe(`highlight=${ID}`);

      await tabs.openInNewTab("/v/b.md", { anchor: `highlight=${ID}` });
      expect(tabs.activeTab().editor.reading()).toBe(true);
    });

    it("leaves the editor of a tab that shows the note", async () => {
      await tabs.openInNewTab("/v/a.md");
      const tab = tabs.activeTab();
      await tab.editor.setMode("live");
      expect(tab.editor.editing()).toBe(true);

      await tabs.openPreview("/v/a.md", { anchor: `highlight=${ID}` });
      expect(tabs.activeTab()).toBe(tab);
      expect(tab.editor.editing()).toBe(false);
      expect(tab.editor.reading()).toBe(true);
      expect(tab.doc.pendingAnchor()).toBe(`highlight=${ID}`);
      expect(tab.doc.pendingLine()).toBeNull();
    });

    it("keeps the mode of the tab for any other anchor", async () => {
      await tabs.openPreview("/v/a.md", { anchor: "heading" });
      expect(tabs.activeTab().editor.reading()).toBe(false);
    });
  });

  describe("preview tab", () => {
    const paths = () => tabs.focusedPane().tabs.map((t) => t.doc.path());

    it("a click opens in the empty tab as the preview, the next click replaces it", async () => {
      await tabs.openPreview("/v/a.md");
      expect(paths()).toEqual(["/v/a.md"]);
      expect(tabs.isPreview(tabs.activeTab())).toBe(true);
      await tabs.openPreview("/v/b.md");
      expect(paths()).toEqual(["/v/b.md"]);
      expect(
        tabs
          .activeTab()
          .doc.historyState()
          .history.map((e) => e.path),
      ).toEqual(["/v/a.md", "/v/b.md"]);
    });

    it("adds the preview tab beside pinned tabs and keeps at most one", async () => {
      await tabs.openInNewTab("/v/a.md");
      await tabs.openPreview("/v/b.md");
      await tabs.openPreview("/v/c.md");
      expect(paths()).toEqual([null, "/v/a.md", "/v/c.md"]);
      expect(tabs.focusedPane().tabs.filter((t) => tabs.isPreview(t)).length).toBe(1);
      expect(shown()).toBe("/v/c.md");
    });

    it("shows a note that a pinned tab has instead of a second copy", async () => {
      await tabs.openInNewTab("/v/a.md");
      const pinned = tabs.activeTab();
      await tabs.openPreview("/v/b.md");
      await tabs.openPreview("/v/a.md");
      expect(tabs.activeTab()).toBe(pinned);
      expect(paths().filter((p) => p === "/v/a.md").length).toBe(1);
      expect(paths()).toContain("/v/b.md");
    });

    it("a double click pins the preview tab that shows the note, or opens a new tab", async () => {
      await tabs.openPreview("/v/a.md");
      await tabs.openPinned("/v/a.md");
      expect(tabs.activeTab().pinned()).toBe(true);
      await tabs.openPreview("/v/b.md");
      expect(paths()).toEqual(["/v/a.md", "/v/b.md"]);
      await tabs.openPinned("/v/c.md");
      expect(paths()).toEqual(["/v/a.md", "/v/b.md", "/v/c.md"]);
      expect(tabs.activeTab().pinned()).toBe(true);
      expect(tabs.focusedPane().tabs.filter((t) => tabs.isPreview(t)).length).toBe(1);
    });

    it("a double click while the first click still reads the note pins that tab", async () => {
      const click = tabs.openPreview("/v/a.md");
      const dbl = tabs.openPinned("/v/a.md");
      await Promise.all([click, dbl]);
      expect(paths()).toEqual(["/v/a.md"]);
      expect(tabs.activeTab().pinned()).toBe(true);
    });

    it("pins on the first edit, on a save, on Keep open and when the tab moves", async () => {
      const pins: Array<(t: ReturnType<TabsService["activeTab"]>) => unknown> = [
        (t) => t.doc.typed("/v/a.md", "x"),
        (t) => t.doc.write("/v/a.md", "x"),
        () => tabs.keepOpen(),
      ];
      for (const pin of pins) {
        tabs.reset();
        await tabs.openPreview("/v/a.md");
        await pin(tabs.activeTab());
        expect(tabs.activeTab().pinned()).toBe(true);
      }
      tabs.reset();
      await tabs.openInNewTab("/v/b.md");
      await tabs.openPreview("/v/a.md");
      tabs.moveTab(tabs.focusedPane().id, 2, 0);
      expect(tabs.focusedPane().tabs[0].pinned()).toBe(true);
    });

    it("never replaces a tab with unsaved text", async () => {
      await tabs.openPreview("/v/a.md");
      const first = tabs.activeTab();
      vi.spyOn(first.editor, "unsaved").mockReturnValue(true);
      await tabs.openPreview("/v/b.md");
      expect(first.doc.path()).toBe("/v/a.md");
      expect(paths()).toEqual(["/v/a.md", "/v/b.md"]);
    });

    it("views and new tabs are pinned", async () => {
      expect(tabs.newTab().pinned()).toBe(true);
      expect(tabs.openView("settings").pinned()).toBe(true);
      await tabs.openPreview("/v/a.md");
      expect(tabs.panes()[0].tabs.filter((t) => tabs.isPreview(t)).length).toBe(1);
    });

    it("drops the new preview tab again when the note cannot be opened", async () => {
      await tabs.openInNewTab("/v/a.md");
      await tabs.openPreview("/v/b.md");
      await tabs.openInNewTab("/v/c.md");
      const before = paths().length;
      await expect(tabs.openPreview("/v/missing.md")).rejects.toThrow("missing");
      expect(paths().length).toBe(before);
    });

    it("stores the preview state in the layout and restores it", async () => {
      await tabs.openInNewTab("/v/a.md");
      await tabs.openPreview("/v/b.md");
      const layout = tabs.snapshot();
      expect(layout.panes[0].tabs.map((t) => t.preview)).toEqual([false, false, true]);
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [...ACTIVE_TAB_PROVIDERS] });
      tabs = TestBed.inject(TabsService);
      expect(await tabs.restore(layout)).toBe(true);
      expect(tabs.focusedPane().tabs.map((t) => tabs.isPreview(t))).toEqual([false, false, true]);
    });

    it("restores at most one preview tab per pane", async () => {
      const state = (path: string, preview: boolean) => ({
        view: null,
        path,
        history: [path],
        index: 0,
        editing: false,
        line: null,
        preview,
      });
      await tabs.restore({
        panes: [{ tabs: [state("/v/a.md", true), state("/v/b.md", true)], active: 0 }],
        focused: 0,
        ratio: 0.5,
      });
      expect(tabs.focusedPane().tabs.map((t) => tabs.isPreview(t))).toEqual([true, false]);
    });

    it("with the setting off a click opens in the shown tab and Keep open does nothing", async () => {
      TestBed.inject(SettingsService).previewTabs.set(false);
      await tabs.openPreview("/v/a.md");
      await tabs.openPreview("/v/b.md");
      expect(paths()).toEqual(["/v/b.md"]);
      tabs.keepOpen();
      expect(tabs.activeTab().pinned()).toBe(false);
      await tabs.openPinned("/v/c.md");
      expect(paths()).toEqual(["/v/c.md"]);
    });
  });

  it("gives components created with a tab's injector that tab's services", async () => {
    @Component({ selector: "app-probe", template: "{{ doc.path() }}" })
    class ProbeComponent {
      readonly doc = inject(DocumentService);
    }
    @Component({
      selector: "app-host",
      imports: [NgComponentOutlet],
      template: '<ng-container *ngComponentOutlet="probe; injector: injector" />',
    })
    class HostComponent {
      probe = ProbeComponent;
      injector = tabs.panes()[0].tabs[0].injector;
    }
    await TestBed.inject(DocumentService).open("/v/a.md");
    await tabs.openInNewTab("/v/b.md");
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toBe("/v/a.md");
  });

  describe("openBase", () => {
    it("openNewBase asks the tab for the name of the new base (#1014)", () => {
      const tab = tabs.openNewBase("/v/Untitled.base");
      expect(tab.base()).toBe("/v/Untitled.base");
      expect(tab.baseNaming()).toBe(true);
      expect(tabs.openBase("/v/Library.base").baseNaming()).toBe(false);
    });

    it("opens a tab with the view base and focuses it when the file is opened again", async () => {
      const tab = tabs.openBase("/v/Library.base");

      expect(tab.view()).toBe("base");
      expect(tab.base()).toBe("/v/Library.base");
      expect(tabs.activeTab()).toBe(tab);
      expect(tabs.showWorkspace()).toBe(true);

      await tabs.openInNewTab("/v/a.md");
      expect(tabs.openBase("/v/Library.base")).toBe(tab);
      expect(tabs.activeTab()).toBe(tab);
      expect(tabs.panes()[0].tabs.length).toBe(3);

      expect(tabs.openBase("/v/Other.base")).not.toBe(tab);
    });

    it("opens a tab with the view skill and focuses it when the skill is opened again (#1159)", async () => {
      const file = ".agents/skills/weekly/SKILL.md";
      const tab = tabs.openSkill(file);

      expect(tab.view()).toBe("skill");
      expect(tab.skill()).toBe(file);
      expect(tabs.activeTab()).toBe(tab);

      await tabs.openInNewTab("/v/a.md");
      expect(tabs.openSkill(file)).toBe(tab);
      expect(tabs.activeTab()).toBe(tab);
      expect(tabs.panes()[0].tabs.length).toBe(3);

      expect(tabs.openSkill(".claude/skills/other/SKILL.md")).not.toBe(tab);
    });

    it("opens a mind map tab per start, focuses it again and does not store it (#1234)", async () => {
      const note = { note: { root: "/v", path: "a.md" } };
      const tab = tabs.openMindMap(note);
      expect(tab.view()).toBe("mind-map");
      expect(tab.mindMap()).toEqual(note);

      await tabs.openInNewTab("/v/a.md");
      expect(tabs.openMindMap({ note: { root: "/v", path: "a.md" } })).toBe(tab);
      expect(tabs.activeTab()).toBe(tab);

      const query = tabs.openMindMap({ query: "tag:#x" });
      expect(query).not.toBe(tab);
      expect(tabs.openMindMap({ query: "tag:#x" })).toBe(query);
      expect(tabs.openMindMap({ note: { root: "/w", path: "a.md" } })).not.toBe(tab);
      expect(tabs.snapshot().panes[0].tabs.map((t) => t.view)).not.toContain("mind-map");
    });

    it("opens one graph tab, focuses it from either pane and does not store it (#1227)", async () => {
      const tab = tabs.openView("graph");
      expect(tab.view()).toBe("graph");

      await tabs.openInNewTab("/v/a.md");
      expect(tabs.openView("graph")).toBe(tab);
      expect(tabs.activeTab()).toBe(tab);
      expect(tabs.panes()[0].tabs.length).toBe(3);

      const first = tabs.panes()[0].id;
      await tabs.splitRight();
      expect(tabs.panes().length).toBe(2);
      expect(tabs.focusedPane().id).not.toBe(first);
      expect(tabs.openView("graph")).toBe(tab);
      expect(tabs.focusedPane().id).toBe(first);
      expect(
        tabs
          .panes()
          .flatMap((p) => p.tabs)
          .filter((t) => t.view() === "graph"),
      ).toEqual([tab]);
      expect(tabs.snapshot().panes[0].tabs.map((t) => t.view)).not.toContain("graph");
    });

    it("follows a renamed base, also one in a renamed folder (#969)", () => {
      const a = tabs.openBase("/v/Library.base");
      const b = tabs.openBase("/v/d/Other.base");
      tabs.renameFileTabs("/v/Library.base", "/v/Reads.base");
      expect(a.base()).toBe("/v/Reads.base");
      expect(b.base()).toBe("/v/d/Other.base");
      tabs.renameFileTabs("/v/d", "/v/e");
      expect(b.base()).toBe("/v/e/Other.base");
    });

    it("moves the YAML session of a renamed base to the new path (#969)", () => {
      const relocate = vi.spyOn(BaseSourceService.prototype, "relocate");
      const a = tabs.openBase("/v/Library.base");
      tabs.openBase("/v/Other.base");
      tabs.renameFileTabs("/v/Library.base", "/v/Reads.base");
      expect(relocate).toHaveBeenCalledTimes(1);
      expect(relocate).toHaveBeenCalledWith("/v/Reads.base");
      expect(a.base()).toBe("/v/Reads.base");
    });

    it("does not store the table tab with the layout", () => {
      tabs.openBase("/v/Library.base");

      expect(tabs.snapshot().panes[0].tabs.at(-1)?.view).toBeNull();
    });
  });

  describe("editBase", () => {
    it("opens the base tab already in the YAML mode and switches an open one", async () => {
      const source = vi.spyOn(BaseSourceService.prototype, "showSource").mockResolvedValue();
      const tab = tabs.openBase("/v/Library.base");
      await tabs.editBase("/v/Library.base");
      expect(source).toHaveBeenCalledWith("/v/Library.base");
      expect(tabs.panes()[0].tabs.filter((t) => t.base() === "/v/Library.base")).toEqual([tab]);

      await tabs.editBase("/v/Other.base");
      expect(tabs.activeTab().base()).toBe("/v/Other.base");
      expect(source).toHaveBeenCalledWith("/v/Other.base");
      // The mode is not stored with the layout.
      expect(tabs.snapshot().panes[0].tabs.at(-1)?.view).toBeNull();
      source.mockRestore();
    });
  });

  describe("openEpub", () => {
    it("opens a tab with the view epub and the book; the tab title is the book title", async () => {
      const tab = await tabs.openEpub("/v/Books/sample.epub");

      expect(tab.view()).toBe("epub");
      expect(tab.epub()?.path).toBe("/v/Books/sample.epub");
      expect(tab.epub()?.title).toBe("Nixe Sample Book");
      expect(tabs.activeTab()).toBe(tab);
      expect(tabs.showWorkspace()).toBe(true);
    });

    it("downloads the book of an https link and opens the local file once", async () => {
      const url = "https://example.org/books/sample.epub";
      const tab = await tabs.openEpub(url);

      expect(invoke).toHaveBeenCalledWith("download_epub", { url });
      expect(tab.epub()?.path).toBe("/data/books/sample-1.epub");
      const count = tabs.panes()[0].tabs.length;
      expect(await tabs.openEpub(url)).toBe(tab);
      expect(tabs.panes()[0].tabs.length).toBe(count);
    });

    it("opens no tab when the download is refused", async () => {
      invoke.mockImplementation(async (cmd: string) => {
        if (cmd === "download_epub") throw "book too large (limit 50 MB)";
        return undefined;
      });
      await expect(tabs.openEpub("https://example.org/big.epub")).rejects.toMatch("too large");
      expect(tabs.panes()[0].tabs.length).toBe(1);
    });

    it("focuses the tab that reads the book already", async () => {
      const first = await tabs.openEpub("/v/Books/sample.epub");
      await tabs.openInNewTab("/v/a.md");

      const again = await tabs.openEpub("/v/Books/sample.epub");

      expect(again).toBe(first);
      expect(tabs.activeTab()).toBe(first);
      expect(tabs.panes()[0].tabs.length).toBe(3);
    });

    describe("at a highlight (#825)", () => {
      const id = "20261202T101500Z-0a1b2c";
      const stored = (over: Record<string, unknown> = {}) => ({
        id,
        kind: "epub",
        root: "v",
        path: "Books/sample.epub",
        cfi: "epubcfi(/6/4!/4/2,/1:0,/1:5)",
        ...over,
      });

      beforeEach(() => TestBed.inject(WorkspaceService).vaultRoot.set("/v"));

      it("hands the anchor of the highlight to a new tab", async () => {
        answer(stored());
        const tab = await tabs.openEpub("/v/Books/sample.epub", { highlight: id });
        expect(invoke).toHaveBeenCalledWith("highlight_get", { id });
        expect(tab.epubTarget).toBe("epubcfi(/6/4!/4/2,/1:0,/1:5)");
        expect(notice()).toBeUndefined();
      });

      it("focuses the open book and jumps to the passage", async () => {
        answer(stored());
        const first = await tabs.openEpub("/v/Books/sample.epub");
        await tabs.openInNewTab("/v/a.md");
        const showTarget = vi.fn(async () => undefined);
        first.epubReader = { showTarget } as never;
        const again = await tabs.openEpub("/v/Books/sample.epub", { highlight: id });
        expect(again).toBe(first);
        expect(tabs.activeTab()).toBe(first);
        expect(first.epubTarget).toBe("epubcfi(/6/4!/4/2,/1:0,/1:5)");
        expect(showTarget).toHaveBeenCalled();
      });

      it("opens the book as before and says so for an unknown or removed id", async () => {
        answer(null);
        const tab = await tabs.openEpub("/v/Books/sample.epub", { highlight: id });
        expect(tab.view()).toBe("epub");
        expect(tab.epubTarget).toBeNull();
        expect(notice()).toBe("The highlight no longer exists");
      });

      it("does not jump to a highlight of another book or another kind", async () => {
        answer(stored({ path: "Books/other.epub" }));
        expect(
          (await tabs.openEpub("/v/Books/sample.epub", { highlight: id })).epubTarget,
        ).toBeNull();
        expect(notice()).toBe("The highlight belongs to another source");
        TestBed.inject(HighlightsService).notice.set(null);
        answer(stored({ kind: "pdf", cfi: null }));
        await tabs.openEpub("/v/Books/sample.epub", { highlight: id });
        expect(notice()).toBe("The highlight belongs to another source");
      });

      it("asks nothing without a highlight", async () => {
        await tabs.openEpub("/v/Books/sample.epub");
        expect(invoke).not.toHaveBeenCalledWith("highlight_get", expect.anything());
      });
    });

    it("opens no tab for a book that cannot be read", async () => {
      await expect(tabs.openEpub("/elsewhere/b.epub")).rejects.toMatch("outside");

      expect(tabs.panes()[0].tabs.length).toBe(1);
      expect(tabs.activeTab().view()).toBeNull();
    });

    it("does not store the reader tab with the layout", async () => {
      await tabs.openEpub("/v/Books/sample.epub");

      expect(tabs.snapshot().panes[0].tabs[0].view).toBeNull();
    });
  });
  describe("openPdf", () => {
    /** A stand-in for PDF.js: a document that counts how often it is destroyed. */
    const fakeDocument = () => {
      const destroy = vi.fn(async () => undefined);
      return { numPages: 3, destroy, loadingTask: { destroy } };
    };
    type FakeDocument = ReturnType<typeof fakeDocument>;
    let pdfs: {
      tabSupported: boolean;
      load: Mock<(path: string) => Promise<PdfFile>>;
      openWithSystem: Mock<(path: string) => Promise<void>>;
      locate: Mock<(path: string) => { root: string; rel: string } | null>;
    };
    /** True when the tab let go of the document and the document was destroyed exactly once. */
    const destroyed = (tab: { pdf(): PdfFile | null }, doc: FakeDocument) =>
      tab.pdf() === null && doc.destroy.mock.calls.length === 1;

    beforeEach(() => {
      pdfs = {
        tabSupported: true,
        load: vi.fn(async (path: string): Promise<PdfFile> => {
          if (!/\.pdf$/i.test(path)) throw new Error("This file is not a valid PDF: bad");
          return new PdfFile(path, fakeDocument() as never);
        }),
        openWithSystem: vi.fn(async (_path: string) => undefined),
        locate: vi.fn((path: string) =>
          path.startsWith("/v/") ? { root: "v", rel: path.slice(3) } : null,
        ),
      };
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [...ACTIVE_TAB_PROVIDERS, { provide: PdfService, useValue: pdfs }],
      });
      tabs = TestBed.inject(TabsService);
    });

    const documentOf = (tab: { pdf(): PdfFile | null }) =>
      tab.pdf()!.document as unknown as FakeDocument;

    it("opens a tab with the view pdf; the title is the file name", async () => {
      const tab = (await tabs.openPdf("C:\\v\\Papers\\doc.pdf"))!;

      expect(tab.view()).toBe("pdf");
      expect(tab.pdf()?.path).toBe("C:/v/Papers/doc.pdf");
      expect(tab.pdf()?.title).toBe("doc.pdf");
      expect(tabs.activeTab()).toBe(tab);
      expect(tabs.showWorkspace()).toBe(true);
    });

    it("loads the document before the tab is created", async () => {
      let release!: () => void;
      pdfs.load.mockImplementationOnce(
        (path: string) =>
          new Promise<PdfFile>((resolve) => {
            release = () => resolve(new PdfFile(path, fakeDocument() as never));
          }),
      );
      const opening = tabs.openPdf("/v/doc.pdf");
      await Promise.resolve();
      expect(tabs.panes()[0].tabs.length).toBe(1);

      release();
      await opening;
      expect(tabs.panes()[0].tabs.length).toBe(2);
    });

    it("opens no tab for a PDF that cannot be read and gives the error", async () => {
      await expect(tabs.openPdf("/v/broken.txt")).rejects.toThrow("not a valid PDF");

      expect(tabs.panes()[0].tabs.length).toBe(1);
      expect(tabs.activeTab().view()).toBeNull();
    });

    it("focuses the tab that shows the PDF already", async () => {
      const first = (await tabs.openPdf("/v/doc.pdf"))!;
      await tabs.openInNewTab("/v/a.md");

      const again = await tabs.openPdf("/v/doc.pdf");

      expect(again).toBe(first);
      expect(tabs.activeTab()).toBe(first);
      expect(tabs.panes()[0].tabs.length).toBe(3);
      expect(pdfs.load).toHaveBeenCalledTimes(1);
    });

    it("opens one tab when the same PDF is opened twice before the first load ends", async () => {
      const [a, b] = await Promise.all([tabs.openPdf("/v/doc.pdf"), tabs.openPdf("/v/doc.pdf")]);

      expect(a).toBe(b);
      expect(pdfs.load).toHaveBeenCalledTimes(1);
      expect(tabs.panes()[0].tabs.filter((t) => t.view() === "pdf").length).toBe(1);
    });

    it.each([
      ["openPreview", true],
      ["openPreview", false],
      ["openInNewTab", true],
      ["openPinned", true],
      ["openPinned", false],
    ] as const)("%s opens a PDF in the PDF tab (previews: %s)", async (method, previews) => {
      TestBed.inject(SettingsService).previewTabs.set(previews);

      await tabs[method]("C:\\v\\Doc.PDF", { line: 3 });
      await tabs[method]("C:/v/Doc.PDF");

      expect(tabs.activeTab().view()).toBe("pdf");
      expect(tabs.activeTab().pdf()?.path).toBe("C:/v/Doc.PDF");
      expect(tabs.activeTab().doc.path()).toBeNull();
      expect(tabs.panes()[0].tabs.length).toBe(2);
      expect(pdfs.load).toHaveBeenCalledTimes(1);
    });

    it("openPreview hands a PDF to the system app on a mobile system, without a tab", async () => {
      pdfs.tabSupported = false;

      await tabs.openPreview("/v/doc.pdf");

      expect(pdfs.openWithSystem).toHaveBeenCalledWith("/v/doc.pdf");
      expect(tabs.panes()[0].tabs.length).toBe(1);
    });

    it("destroys the document once when the tab closes", async () => {
      const tab = (await tabs.openPdf("/v/doc.pdf"))!;
      const doc = documentOf(tab);

      tabs.closeTab(tabs.panes()[0].id, tab.id);
      TestBed.tick();
      TestBed.tick();

      expect(destroyed(tab, doc)).toBe(true);
    });

    it("destroys the document when the tab goes with close others, close all or a reset", async () => {
      const a = (await tabs.openPdf("/v/a.pdf"))!;
      const docA = documentOf(a);
      const b = (await tabs.openPdf("/v/b.pdf"))!;
      const docB = documentOf(b);
      await tabs.openInNewTab("/v/a.md");

      tabs.closeOthers();
      TestBed.tick();
      expect(destroyed(a, docA)).toBe(true);
      expect(destroyed(b, docB)).toBe(true);

      const c = (await tabs.openPdf("/v/c.pdf"))!;
      const docC = documentOf(c);
      tabs.reset();
      TestBed.tick();
      expect(destroyed(c, docC)).toBe(true);
    });

    it("destroys the document when a note opens in the tab", async () => {
      const tab = (await tabs.openPdf("/v/doc.pdf"))!;
      const doc = documentOf(tab);

      tab.view.set(null);
      TestBed.tick();

      expect(destroyed(tab, doc)).toBe(true);
      expect(tabs.panes()[0].tabs).toContain(tab);
    });

    it("keeps the document while the tab is only hidden", async () => {
      const tab = (await tabs.openPdf("/v/doc.pdf"))!;
      await tabs.openInNewTab("/v/a.md");
      TestBed.tick();

      expect(tab.pdf()).not.toBeNull();
      expect(documentOf(tab).destroy).not.toHaveBeenCalled();
    });

    it("destroys a loaded document that finds no room for a tab", async () => {
      for (let i = tabs.panes()[0].tabs.length; i < MAX_TABS; i++) tabs.newTab();
      const doc = fakeDocument();
      pdfs.load.mockResolvedValueOnce(new PdfFile("/v/doc.pdf", doc as never));

      await expect(tabs.openPdf("/v/doc.pdf")).rejects.toThrow(/At most/);

      expect(doc.destroy).toHaveBeenCalledTimes(1);
    });

    it("does not store the PDF tab with the layout", async () => {
      await tabs.openPdf("/v/doc.pdf");

      // The empty first tab and the PDF tab: neither has a view or a path that is stored.
      const stored = tabs.snapshot().panes[0].tabs;
      expect(stored.map((t) => t.view)).toEqual([null, null]);
      expect(stored.map((t) => t.path)).toEqual([null, null]);
    });

    it("hands the file to the system opener where there is no PDF tab", async () => {
      pdfs.tabSupported = false;

      expect(await tabs.openPdf("/v/doc.pdf")).toBeNull();

      expect(pdfs.openWithSystem).toHaveBeenCalledWith("/v/doc.pdf");
      expect(pdfs.load).not.toHaveBeenCalled();
      expect(tabs.panes()[0].tabs.length).toBe(1);
    });

    describe("at a highlight (#829)", () => {
      const id = "20261202T101500Z-0a1b2c";
      const stored = (over: Record<string, unknown> = {}) => ({
        id,
        kind: "pdf",
        root: "v",
        path: "Papers/doc.pdf",
        page: 2,
        prefix: "",
        suffix: "",
        quote: "passage",
        comment: "",
        ...over,
      });

      it("hands the highlight to a new tab", async () => {
        answer(stored());
        const tab = (await tabs.openPdf("/v/Papers/doc.pdf", { highlight: id }))!;
        expect(invoke).toHaveBeenCalledWith("highlight_get", { id });
        expect(tab.pdf()?.target).toMatchObject({ id, page: 2 });
        expect(notice()).toBeUndefined();
      });

      it("focuses the open PDF and goes to the passage", async () => {
        answer(stored());
        const first = (await tabs.openPdf("/v/Papers/doc.pdf"))!;
        await tabs.openInNewTab("/v/a.md");
        const showTarget = vi.fn();
        first.pdf()!.viewer.set({ showTarget } as never);
        const again = await tabs.openPdf("/v/Papers/doc.pdf", { highlight: id });
        expect(again).toBe(first);
        expect(tabs.activeTab()).toBe(first);
        expect(first.pdf()!.target).toMatchObject({ id });
        expect(showTarget).toHaveBeenCalled();
      });

      it("opens the PDF as before and says so for an unknown id, another source or kind", async () => {
        answer(null);
        const tab = (await tabs.openPdf("/v/Papers/doc.pdf", { highlight: id }))!;
        expect(tab.pdf()!.target).toBeNull();
        expect(notice()).toBe("The highlight no longer exists");
        for (const other of [
          stored({ path: "Papers/other.pdf" }),
          stored({ kind: "epub", page: null }),
          stored({ root: "Books" }),
        ]) {
          TestBed.inject(HighlightsService).notice.set(null);
          answer(other);
          await tabs.openPdf("/v/Papers/doc.pdf", { highlight: id });
          expect(tab.pdf()!.target).toBeNull();
          expect(notice()).toBe("The highlight belongs to another source");
        }
      });

      it("asks nothing without a highlight", async () => {
        await tabs.openPdf("/v/Papers/doc.pdf");
        expect(invoke).not.toHaveBeenCalledWith("highlight_get", expect.anything());
      });
    });
  });
});
