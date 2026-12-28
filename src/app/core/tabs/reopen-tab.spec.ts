// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { fakeBackend } from "../../../testing/fake-backend";
import type { FakeBackend } from "../../../testing/fake-backend";
import { AppCommandsService } from "../commands/app-commands.service";
import { windowCommands } from "../commands/window.commands";
import { BaseSourceService } from "../editor/base-source.service";
import type { EditorHandle } from "../editor/editor.service";
import { PdfFile } from "../pdf/pdf-file";
import { PdfTabsService } from "../pdf/pdf-tabs.service";
import { PdfService } from "../pdf/pdf.service";
import { CLOSED_TABS_LIMIT } from "./closed-tabs";
import { reopenClosedTab } from "./reopen-tab";
import type { Tab } from "./tab";
import { ACTIVE_TAB_PROVIDERS, TabsService } from "./tabs.service";

describe("reopening closed tabs (#1989)", () => {
  let tabs: TabsService;
  let fake: FakeBackend;
  let files: Map<string, string>;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    window.matchMedia ??= (() => ({ matches: false, addEventListener: vi.fn() })) as never;
    fake = fakeBackend({
      findWikiRoot: async () => "/v",
      isUtf8File: async () => true,
      watchFile: async () => undefined,
    });
    files = fake.useFiles();
    for (let i = 0; i < 30; i++) files.set(`/v/n${i}.md`, `# ${i}`);
    for (const name of ["a.base", "i.png", "d.pdf"]) files.set(`/v/${name}`, "");
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [...ACTIVE_TAB_PROVIDERS] });
    const pdfs = TestBed.inject(PdfService);
    vi.spyOn(pdfs, "load").mockImplementation(async (path) => {
      const document = { loadingTask: { destroy: async () => undefined } };
      return new PdfFile(path, document as never);
    });
    tabs = TestBed.inject(TabsService);
  });

  afterEach(() => fake.verify());

  const openEpub = vi.fn(async (_path: string) => tabs.newTab());
  const reopen = () =>
    reopenClosedTab(
      tabs,
      { epub: { open: openEpub }, pdf: TestBed.inject(PdfTabsService) },
      () => "/v",
    );
  const note = (i: number) => `/v/n${i}.md`;
  const shown = (pane = 0) => tabs.panes()[pane].tabs.map((t) => t.doc.path());

  /** The notes 0 … count-1, each in a tab of its own, without the empty first one. */
  async function open(count: number): Promise<Tab[]> {
    const empty = tabs.activeTab();
    for (let i = 0; i < count; i++) await tabs.openInNewTab(note(i));
    tabs.closeTab(tabs.panes()[0].id, empty.id);
    return [...tabs.panes()[0].tabs];
  }
  const close = (tab: Tab, pane = 0) => tabs.closeTab(tabs.panes()[pane].id, tab.id);

  it("goes back through the closed tabs, at least twenty", async () => {
    const all = await open(25);
    for (const tab of all.slice(2)) close(tab);
    for (let i = 0; i < 23; i++) await reopen();
    expect(shown()).toEqual(all.map((_, i) => note(i)));
    expect(tabs.closed.any()).toBe(false);
    expect(CLOSED_TABS_LIMIT).toBeGreaterThanOrEqual(20);
  });

  it("takes one tab per call when the calls overlap", async () => {
    const [, b, c] = await open(3);
    close(b);
    close(c);
    await Promise.all([reopen(), reopen()]);
    expect(shown()).toEqual([note(0), note(1), note(2)]);
  });

  it("returns the tab to its place, shown, with history, mode and line", async () => {
    const [, b] = await open(3);
    await b.doc.open(note(5));
    b.editor.applyMode("source");
    b.editor.editing.set(true);
    b.scrollLine = 7;
    close(b);

    await reopen();

    const tab = tabs.panes()[0].tabs[1];
    expect(tabs.activeTab()).toBe(tab);
    expect(tab.doc.path()).toBe(note(5));
    expect(tab.doc.historyState().history.map((e) => e.path)).toEqual([note(1), note(5)]);
    expect(tab.editor.editing()).toBe(true);
    expect(tab.editor.source()).toBe(true);
    expect(tab.editor.startLine()).toBe(7);
  });

  it("brings back the reading view at its line, and a preview tab as one", async () => {
    await open(1);
    await tabs.openPreview(note(3));
    const preview = tabs.activeTab();
    preview.editor.applyMode("reading");
    preview.scrollLine = 4;
    close(preview);

    await reopen();

    const tab = tabs.activeTab();
    expect(tab.editor.reading()).toBe(true);
    expect(tab.editor.editing()).toBe(false);
    expect(tab.doc.pendingLine()).toBe(4);
    expect(tabs.isPreview(tab)).toBe(true);
  });

  it("uses the focused pane when the pane of the tab is gone", async () => {
    await open(2);
    await tabs.splitRight();
    close(tabs.activeTab(), 1);
    expect(tabs.panes()).toHaveLength(1);

    await reopen();

    expect(tabs.panes()).toHaveLength(1);
    // At the place it had in the pane that is gone: the first one.
    expect(shown()).toEqual([note(1), note(0), note(1)]);
  });

  it("returns the tab to its pane when the other one has the focus", async () => {
    await open(2);
    await tabs.splitRight();
    close(tabs.panes()[0].tabs[0]);

    await reopen();

    expect(shown(0)).toEqual([note(0), note(1)]);
    expect(shown(1)).toEqual([note(1)]);
    expect(tabs.focusedPane()).toBe(tabs.panes()[0]);
  });

  it("works for a PDF, a base, an image and a view tab", async () => {
    await open(1);
    const pdf = (await TestBed.inject(PdfTabsService).open("/v/d.pdf"))!;
    pdf.pdf()!.page.set(3);
    pdf.pdf()!.zoom.set(150);
    pdf.pdf()!.position = { page: 3, offset: 0.5 };
    const base = tabs.openBase("/v/a.base");
    base.baseChoice.set({ view: { index: 1, name: "x" }, sort: null });
    tabs.openImage("/v/i.png");
    tabs.openView("settings");
    tabs.openMindMap({ query: "q" });
    tabs.closeOthers(tabs.panes()[0].id, tabs.panes()[0].tabs[0].id);

    for (let i = 0; i < 5; i++) await reopen();

    const all = tabs.panes()[0].tabs;
    expect(all.map((t) => t.view())).toEqual([
      null,
      "pdf",
      "base",
      "image",
      "settings",
      "mind-map",
    ]);
    expect(all[1].pdf()!.page()).toBe(3);
    expect(all[1].pdf()!.zoom()).toBe(150);
    expect(all[1].pdf()!.position).toEqual({ page: 3, offset: 0.5 });
    expect(all[2].base()).toBe("/v/a.base");
    expect(all[2].baseChoice().view).toEqual({ index: 1, name: "x" });
    expect(all[3].image()).toBe("/v/i.png");
    expect(all[5].mindMap()).toEqual({ query: "q" });
  });

  it("leaves a base that is open already as it is", async () => {
    await open(1);
    const closedBase = tabs.openBase("/v/a.base");
    closedBase.baseChoice.set({ view: { index: 0, name: "old" }, sort: null });
    closedBase.injector.get(BaseSourceService).editing.set(true);
    close(closedBase);
    const base = tabs.openBase("/v/a.base");
    base.baseChoice.set({ view: { index: 1, name: "new" }, sort: null });
    const showSource = vi.spyOn(base.injector.get(BaseSourceService), "showSource");

    await reopen();

    expect(tabs.activeTab()).toBe(base);
    expect(base.baseChoice().view).toEqual({ index: 1, name: "new" });
    expect(showSource).not.toHaveBeenCalled();
  });

  it("works for a book and a skill", async () => {
    await open(1);
    const skill = tabs.openSkill("skills/s/SKILL.md");
    files.set("/v/skills/s/SKILL.md", "");
    files.set("/v/b.epub", "");
    const book = tabs.newTab();
    book.epub.set({ path: "/v/b.epub" } as never);
    book.view.set("epub");
    close(skill);
    close(book);

    await reopen();
    expect(openEpub).toHaveBeenCalledWith("/v/b.epub");
    await reopen();

    expect(tabs.activeTab().skill()).toBe("skills/s/SKILL.md");
  });

  it("skips a tab whose file no longer exists", async () => {
    const [, b, c] = await open(3);
    close(b);
    close(c);
    files.delete(note(2));

    await reopen();

    expect(shown()).toEqual([note(0), note(1)]);
    expect(tabs.closed.any()).toBe(false);
  });

  it("keeps the close of others, to the right and all", async () => {
    await open(4);
    const pane = tabs.panes()[0];
    tabs.closeToTheRight(pane.id, pane.tabs[2].id);
    tabs.closeOthers(pane.id, tabs.panes()[0].tabs[1].id);
    tabs.closeAll();
    expect(shown()).toEqual([null]);

    for (let i = 0; i < 4; i++) await reopen();

    expect(shown()).toEqual([note(0), note(1), note(2), note(3)]);
  });

  it("forgets the list when everything is reset, as for another vault", async () => {
    const [, b] = await open(2);
    close(b);
    tabs.reset();
    expect(tabs.closed.any()).toBe(false);
  });

  it("opens nothing when another vault is opened while it looks for the file", async () => {
    const [, b] = await open(2);
    close(b);
    const running = reopen();
    tabs.reset();
    await running;
    expect(shown()).toEqual([null]);
  });

  it("writes the unsaved text before it reads the note again", async () => {
    const [, b] = await open(2);
    b.editor.handle = {
      flush: async () => void files.set(note(1), "typed"),
      dirty: () => true,
      topLine: () => 1,
    } as unknown as EditorHandle;
    close(b);

    await reopen();

    expect(tabs.activeTab().doc.content()).toBe("typed");
  });

  it("forgets the tabs of a profile that is gone", async () => {
    await open(1);
    tabs.openProfile("p");
    tabs.closeProfile("p");
    expect(tabs.closed.any()).toBe(false);
  });

  it("offers the command only while a tab was closed, and it reopens", async () => {
    // The commands of Git ask these when they are registered.
    fake.answer({ gitTokenStatus: async () => false, gitProviderAvailable: async () => false });
    TestBed.inject(AppCommandsService);
    const command = TestBed.runInInjectionContext(windowCommands).find(
      (c) => c.id === "reopen-closed-tab",
    )!;
    expect(command.shortcut).toBe("Mod+Shift+T");
    expect(command.when!()).toBe(false);
    const [, b] = await open(2);
    close(b);
    expect(command.when!()).toBe(true);

    await command.run();

    await vi.waitFor(() => expect(shown()).toEqual([note(0), note(1)]));
  });
});
