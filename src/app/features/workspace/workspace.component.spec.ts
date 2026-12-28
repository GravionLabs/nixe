// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ElementRef, Input, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { fakeBackend } from "../../../testing/fake-backend";
import type { FakeBackend } from "../../../testing/fake-backend";
import { clampRatio, MAX_RATIO, MIN_RATIO } from "../../core/tabs/layout";
import { SettingsService } from "../../core/settings/settings.service";
import { SkillsService } from "../../core/skills/skills.service";
import { ShortcutService } from "../../core/commands/shortcut.service";
import type { Pane, Tab } from "../../core/tabs/tabs.service";
import { ACTIVE_TAB_PROVIDERS, TabsService } from "../../core/tabs/tabs.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { WorkspaceComponent } from "./workspace.component";

/** The terminal of the tab menu (#1362): it can reference the files of the vault `/v`. */
const terminalMock = {
  canReference: (path: string | null) => path?.startsWith("/v/") === true && referenceable.value,
  insertReference: vi.fn(async (_path: string | null) => true),
};
const referenceable = { value: false };

// The specs compile with JIT, which does not register signal inputs: declare the one of the workspace.
Input({ isSignal: true } as Input)(WorkspaceComponent.prototype, "single");

type Items = {
  menu(): Array<{ action: string; shortcut?: string }>;
  items(pane: unknown): Array<{
    label: string;
    title?: string;
    preview?: boolean;
    missing?: boolean;
    modified?: boolean;
  }>;
};

const tabsMock = { isPreview: () => false, panes: signal([]) };

function tab(id: number, path: string, unsaved: boolean) {
  return {
    id,
    view: signal(null),
    doc: { path: signal(path), missing: signal(false) },
    editor: { unsaved: signal(unsaved) },
  } as unknown as Tab;
}

/** Every note of `/v` holds the same heading; set by the cases that open notes. */
let fake: FakeBackend | undefined;
function notesOnDisk(): void {
  fake = fakeBackend({
    readTextFile: async () => "# A",
    pathExists: async () => true,
    findWikiRoot: async () => "/v",
    watchFile: async () => undefined,
    unwatchFile: async () => undefined,
  });
}

describe("WorkspaceComponent", () => {
  afterEach(() => {
    fake?.verify();
    fake = undefined;
  });

  beforeAll(() => {
    try {
      TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
    } catch {
      // Already initialised by another spec in this worker.
    }
  });

  function itemsOf(tabs: Tab[]) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: TabsService, useValue: tabsMock },
        { provide: SettingsService, useValue: { previewTabs: signal(true) } },
        { provide: SkillsService, useValue: { skills: signal([]) } },
        { provide: TerminalService, useValue: terminalMock },
        { provide: ShortcutService, useValue: { display: () => "Ctrl+W" } },
        { provide: ElementRef, useValue: new ElementRef(document.createElement("div")) },
      ],
    });
    const ws = TestBed.runInInjectionContext(() => new WorkspaceComponent());
    const pane = { id: 1, tabs, activeId: tabs[0].id } as Pane;
    return (ws as unknown as Items).items(pane);
  }

  it("shows the shortcut of close-tab in the tab menu", () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: TabsService, useValue: tabsMock },
        { provide: SkillsService, useValue: { skills: signal([]) } },
        { provide: TerminalService, useValue: terminalMock },
        { provide: SettingsService, useValue: { previewTabs: signal(true) } },
        {
          provide: ShortcutService,
          useValue: { display: (id: string) => (id === "close-tab" ? "Ctrl+W" : "") },
        },
        { provide: ElementRef, useValue: new ElementRef(document.createElement("div")) },
      ],
    });
    const ws = TestBed.runInInjectionContext(() => new WorkspaceComponent());
    expect((ws as unknown as Items).menu().map((m) => m.action)).toEqual([
      "keep",
      "close",
      "close-others",
      "close-right",
      "close-all",
      "reference",
    ]);
    expect((ws as unknown as Items).menu()[1]).toMatchObject({ shortcut: "Ctrl+W" });
  });

  describe("the entries that close several tabs", () => {
    type Menu = {
      menu(): Array<{ action: string; label: string; appliesTo?: (id: string) => boolean }>;
      onMenu(pane: Pane, event: { id: string; action: string }): void;
    };

    /** A workspace with the notes a, b and c open in one pane. */
    async function three() {
      notesOnDisk();
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          ...ACTIVE_TAB_PROVIDERS,
          { provide: SkillsService, useValue: { skills: signal([]) } },
          { provide: TerminalService, useValue: terminalMock },
          { provide: TerminalService, useValue: terminalMock },
          { provide: ShortcutService, useValue: { display: () => "" } },
          { provide: SettingsService, useValue: { previewTabs: signal(false) } },
          { provide: ElementRef, useValue: new ElementRef(document.body) },
        ],
      });
      const tabs = TestBed.inject(TabsService);
      const ws = TestBed.runInInjectionContext(() => new WorkspaceComponent()) as unknown as Menu;
      await tabs.activeTab().doc.open("/v/a.md");
      await tabs.openInNewTab("/v/b.md");
      await tabs.openInNewTab("/v/c.md");
      const ids = tabs.panes()[0].tabs.map((t) => String(t.id));
      /** The labels offered in the context menu of a tab. */
      const offered = (id: string) =>
        ws
          .menu()
          .filter((m) => m.appliesTo?.(id) ?? true)
          .map((m) => m.label);
      const choose = (id: string, action: string) => ws.onMenu(tabs.panes()[0], { id, action });
      const paths = () => tabs.panes().map((p) => p.tabs.map((t) => t.doc.path()));
      return { tabs, ids, offered, choose, paths };
    }

    it("offers to reference the note of a tab in the terminal (#1362)", async () => {
      const { ids, offered, choose } = await three();
      referenceable.value = false;
      expect(offered(ids[1])).not.toContain("Reference in terminal");
      referenceable.value = true;
      try {
        expect(offered(ids[1])).toContain("Reference in terminal");
        choose(ids[1], "reference");
        expect(terminalMock.insertReference).toHaveBeenCalledWith("/v/b.md");
      } finally {
        referenceable.value = false;
      }
    });

    it("offers only what has something to close", async () => {
      const { tabs, ids, offered, choose } = await three();
      expect(offered(ids[0])).toEqual(["Close", "Close others", "Close to the right", "Close all"]);
      expect(offered(ids[2])).toEqual(["Close", "Close others", "Close all"]);
      choose(ids[0], "close-others");
      expect(offered(ids[0])).toEqual(["Close", "Close all"]);
      choose(ids[0], "close-all");
      expect(offered(String(tabs.activeTab().id))).toEqual(["Close"]);
    });

    it("closes the others of the chosen tab", async () => {
      const { ids, choose, paths } = await three();
      choose(ids[1], "close-others");
      expect(paths()).toEqual([["/v/b.md"]]);
    });

    it("closes the tabs to the right of the chosen one", async () => {
      const { ids, choose, paths } = await three();
      choose(ids[0], "close-right");
      expect(paths()).toEqual([["/v/a.md"]]);
    });

    it("closes all tabs of the pane of the chosen tab", async () => {
      const { tabs, ids, choose, paths } = await three();
      await tabs.splitRight();
      choose(ids[0], "close-all");
      expect(paths()).toEqual([["/v/c.md"]]);
    });
  });

  it("shows a preview tab in italics with a text alternative, and no mark while previews are off", async () => {
    notesOnDisk();
    const settings = { previewTabs: signal(true) };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        ...ACTIVE_TAB_PROVIDERS,
        { provide: SkillsService, useValue: { skills: signal([]) } },
        { provide: TerminalService, useValue: terminalMock },
        { provide: ShortcutService, useValue: { display: () => "" } },
        { provide: SettingsService, useValue: settings },
        { provide: ElementRef, useValue: new ElementRef(document.body) },
      ],
    });
    const tabs = TestBed.inject(TabsService);
    const workspace = TestBed.runInInjectionContext(() => new WorkspaceComponent());
    await tabs.openPreview("/v/a.md");
    const pane = tabs.panes()[0];
    const items = () => (workspace as unknown as Items).items(pane);
    expect(items()[0]).toMatchObject({ preview: true, title: "/v/a.md (preview)" });
    settings.previewTabs.set(false);
    expect(items()[0]).toMatchObject({ preview: false, title: "/v/a.md" });
    settings.previewTabs.set(true);
    tabs.keepOpen();
    expect(items()[0]).toMatchObject({ preview: false });
  });

  it("marks only the tabs with unsaved edits", () => {
    const a = tab(1, "A.md", true);
    const b = tab(2, "B.md", false);
    expect(itemsOf([a, b]).map((i) => i.modified)).toEqual([true, false]);
  });

  it("follows the unsaved signal of a tab whose editor is gone", () => {
    const a = tab(1, "A.md", true);
    expect(itemsOf([a])[0].modified).toBe(true);
    (a.editor.unsaved as unknown as ReturnType<typeof signal<boolean>>).set(false);
    expect(itemsOf([a])[0].modified).toBe(false);
  });

  it("passes the missing state of a tab to the tab bar", async () => {
    notesOnDisk();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        ...ACTIVE_TAB_PROVIDERS,
        { provide: SkillsService, useValue: { skills: signal([]) } },
        { provide: TerminalService, useValue: terminalMock },
        { provide: ShortcutService, useValue: { display: () => "Ctrl+W" } },
        { provide: SettingsService, useValue: { previewTabs: signal(true) } },
        { provide: ElementRef, useValue: new ElementRef(document.body) },
      ],
    });
    const tabs = TestBed.inject(TabsService);
    const workspace = TestBed.runInInjectionContext(() => new WorkspaceComponent());
    const active = tabs.activeTab();
    await active.doc.open("/v/a.md");
    const pane = tabs.panes()[0];
    expect((workspace as unknown as Items).items(pane)[0]).toMatchObject({
      label: "a",
      missing: false,
    });
    active.doc.missing.set(true);
    expect((workspace as unknown as Items).items(pane)[0].missing).toBe(true);
  });

  it("opens the tooltip of the New tab button below it, the tab bar sits at the top edge", () => {
    const html = readFileSync(join(__dirname, "workspace.component.html"), "utf8");
    const button = html.match(/<button[^>]*aria-label="New tab"[^>]*>/)?.[0] ?? "";
    expect(button).toContain('hx-tooltip="New tab"');
    expect(button).toContain('hxTooltipPosition="bottom"');
  });

  it("resizes the panes with a Helix splitter and stores the divider as a ratio", async () => {
    TestBed.resetTestingModule();
    const ratio = signal(0.5);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: TabsService,
          useValue: {
            panes: signal([
              { id: 1, tabs: [], activeId: 0 },
              { id: 2, tabs: [], activeId: 0 },
            ]),
            split: () => true,
            focusedPane: () => ({ id: 1 }),
            ratio,
            setRatio: (value: number) => ratio.set(clampRatio(value)),
          },
        },
        { provide: SettingsService, useValue: { previewTabs: signal(false) } },
        { provide: SkillsService, useValue: { skills: signal([]) } },
        { provide: TerminalService, useValue: terminalMock },
        { provide: ShortcutService, useValue: { display: () => "", keys: () => [] } },
      ],
    });
    // The panes themselves are not the subject; only the splitter between them is.
    TestBed.overrideComponent(WorkspaceComponent, {
      set: {
        templateUrl: undefined,
        styleUrl: undefined,
        styles: [],
        template: readFileSync(join(__dirname, "workspace.component.html"), "utf8").replace(
          /<section[\s\S]*<\/section>/,
          "",
        ),
      },
    });
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({ width: 1000 } as DOMRect);
    try {
      const fixture = TestBed.createComponent(WorkspaceComponent);
      fixture.autoDetectChanges();
      await fixture.whenStable();
      const el = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>("hx-splitter")!;
      const key = async (name: string) => {
        el.dispatchEvent(new KeyboardEvent("keydown", { key: name, cancelable: true }));
        await fixture.whenStable();
      };
      const pointer = (type: string, clientX: number) => {
        const e = new Event(type, { bubbles: true, cancelable: true });
        Object.assign(e, { clientX, button: 0, pointerId: 1 });
        el.dispatchEvent(e);
      };

      expect(el.getAttribute("aria-valuetext")).toBe("50%");
      await key("ArrowRight");
      expect(ratio()).toBeCloseTo(0.52);
      await key("ArrowLeft");
      expect(ratio()).toBeCloseTo(0.5);
      pointer("pointerdown", 500);
      pointer("pointermove", 600);
      expect(ratio()).toBeCloseTo(0.6);
      pointer("pointermove", 5000);
      expect(ratio()).toBe(MAX_RATIO);
      pointer("pointermove", -5000);
      expect(ratio()).toBe(MIN_RATIO);
      pointer("pointerup", -5000);
    } finally {
      rect.mockRestore();
    }
  });

  describe("on the phone, one note at a time (#1409)", () => {
    /** The rendered workspace with the real tabs; the panes themselves are not rendered. */
    async function render() {
      notesOnDisk();
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          ...ACTIVE_TAB_PROVIDERS,
          { provide: SkillsService, useValue: { skills: signal([]) } },
          { provide: TerminalService, useValue: terminalMock },
          { provide: ShortcutService, useValue: { display: () => "", keys: () => [] } },
          { provide: SettingsService, useValue: { previewTabs: signal(true) } },
        ],
      });
      TestBed.overrideComponent(WorkspaceComponent, {
        set: {
          templateUrl: undefined,
          styleUrl: undefined,
          styles: [],
          template: readFileSync(join(__dirname, "workspace.component.html"), "utf8").replace(
            /<ng-container \*ngComponentOutlet[^>]*\/>/,
            '<p class="shown">{{ tab.doc.path() }}</p>',
          ),
        },
      });
      const tabs = TestBed.inject(TabsService);
      await tabs.openPreview("/v/a.md");
      const fixture = TestBed.createComponent(WorkspaceComponent);
      fixture.componentRef.setInput("single", true);
      fixture.autoDetectChanges();
      await fixture.whenStable();
      const el = fixture.nativeElement as HTMLElement;
      const settle = async (action: () => unknown) => {
        await action();
        await fixture.whenStable();
      };
      const shown = () => [...el.querySelectorAll(".shown")].map((p) => p.textContent?.trim());
      return { tabs, fixture, el, settle, shown };
    }

    it("shows the active tab of the focused pane only, and keeps a stored split", async () => {
      const { tabs, fixture, el, settle, shown } = await render();
      await settle(() => tabs.splitRight());
      await settle(() => tabs.openPreview("/v/b.md"));
      const stored = tabs.snapshot();
      expect(el.querySelectorAll("section.pane")).toHaveLength(1);
      expect(el.querySelector("hx-tab-bar")).toBeNull();
      expect(el.querySelector("hx-splitter")).toBeNull();
      expect(el.querySelector(".pane.focused")).toBeNull();
      expect(shown()).toEqual(["/v/b.md"]);
      expect(tabs.snapshot()).toEqual(stored);
      expect(stored.panes).toHaveLength(2);

      fixture.componentRef.setInput("single", false);
      await fixture.whenStable();
      expect(el.querySelectorAll("section.pane")).toHaveLength(2);
      expect(el.querySelectorAll("hx-tab-bar")).toHaveLength(2);
      expect(el.querySelector("hx-splitter")).not.toBeNull();
    });

    it("goes back and forward through the notes across tabs", async () => {
      const { tabs, settle, shown } = await render();
      // An edited note keeps its tab: the next one opens in a tab of its own.
      tabs.keepOpen();
      await settle(() => tabs.openPreview("/v/b.md"));
      expect(tabs.panes()[0].tabs).toHaveLength(2);
      expect(tabs.activeTab().doc.canGoBack()).toBe(true);
      await settle(() => tabs.activeTab().doc.back());
      expect(shown()).toEqual(["/v/a.md"]);
      await settle(() => tabs.activeTab().doc.forward());
      expect(shown()).toEqual(["/v/b.md"]);

      // Back to the edited note by opening it again, then on into the preview tab, which held b.
      await settle(() => tabs.openPreview("/v/a.md"));
      await settle(() => tabs.openPreview("/v/c.md"));
      const history = tabs.activeTab().doc.historyState();
      expect(history.history.map((e) => e.path)).toEqual([
        "/v/a.md",
        "/v/b.md",
        "/v/a.md",
        "/v/c.md",
      ]);
      expect(history.index).toBe(3);
    });
  });
});
