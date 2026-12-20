// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { MobileShellService } from "../shell/mobile-shell.service";
import type { LayoutState } from "./layout";
import { ACTIVE_TAB_PROVIDERS, TabsService } from "./tabs.service";

/** 70 notes `/v/n1.md` … `/v/n70.md`. */
const FILES: Record<string, string> = Object.fromEntries(
  Array.from({ length: 70 }, (_, i) => [`/v/n${i + 1}.md`, `# N${i + 1}`]),
);
const note = (n: number) => `/v/n${n}.md`;

describe("TabsService at the tab limit (#1622)", () => {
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
      if (cmd === "is_utf8_file") return true;
      return undefined;
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [...ACTIVE_TAB_PROVIDERS] });
    tabs = TestBed.inject(TabsService);
  });

  const phone = () => TestBed.inject(MobileShellService).active.set(true);
  const paths = () => tabs.panes()[0].tabs.map((t) => t.doc.path());

  /** Opens the notes `from` … `to` as on the phone: a tap, then typing, which pins the tab. */
  async function openAndEdit(from: number, to: number): Promise<void> {
    for (let n = from; n <= to; n++) {
      await tabs.openPreview(note(n));
      tabs.activeTab().doc.typed(note(n), `# N${n} edited`);
    }
  }

  it("on the phone, every one of 60 edited notes opens; the oldest tabs make room", async () => {
    phone();

    await openAndEdit(1, 60);

    expect(paths()).toHaveLength(50);
    expect(paths()).toEqual(Array.from({ length: 50 }, (_, i) => note(i + 11)));
    expect(tabs.activeTab().doc.path()).toBe(note(60));
  });

  it("on the phone, closes the tab shown least recently, not the first one", async () => {
    phone();
    await openAndEdit(1, 50);
    // n1 is shown again, so n2 is now the one shown longest ago.
    tabs.activate(tabs.panes()[0].id, tabs.panes()[0].tabs[0].id);

    await tabs.openPreview(note(51));

    expect(paths()).toContain(note(1));
    expect(paths()).not.toContain(note(2));
    expect(paths().at(-1)).toBe(note(51));
  });

  it("on the phone, never closes a tab with unsaved text", async () => {
    phone();
    await openAndEdit(1, 50);
    const dirty = tabs.panes()[0].tabs[0];
    dirty.editor.unsaved.set(true);

    await tabs.openPreview(note(51));

    expect(paths()).toContain(note(1));
    expect(paths()).not.toContain(note(2));
  });

  it("on the phone, fails when every other tab has unsaved text or is a profile form", async () => {
    phone();
    await openAndEdit(1, 49);
    for (const tab of tabs.panes()[0].tabs) tab.editor.unsaved.set(true);
    tabs.openProfile("mine");
    tabs.activate(tabs.panes()[0].id, tabs.panes()[0].tabs[0].id);

    await expect(tabs.openPreview(note(51))).rejects.toThrow("At most 50 tabs can be open.");

    expect(paths()).toHaveLength(50);
    expect(tabs.panes()[0].tabs.some((t) => t.view() === "profile")).toBe(true);
  });

  it("on the phone, a stored layout with 50 tabs opens and a further note still opens", async () => {
    phone();
    const layout: LayoutState = {
      panes: [
        {
          tabs: Array.from({ length: 50 }, (_, i) => ({
            view: null,
            path: note(i + 1),
            history: [],
            index: 0,
            editing: false,
            line: null,
            preview: false,
          })),
          active: 49,
        },
      ],
      focused: 0,
      ratio: 0.5,
    };
    expect(await tabs.restore(layout)).toBe(true);

    await tabs.openPreview(note(51));
    tabs.openView("settings");

    expect(paths()).toHaveLength(50);
    // The restored tabs were never shown, except the active one: they go first, in their order.
    expect(paths().slice(0, 2)).toEqual([note(3), note(4)]);
    expect(paths()).toContain(note(50));
    expect(paths().at(-2)).toBe(note(51));
    expect(tabs.activeTab().view()).toBe("settings");
  });

  it("on the desktop, opening at the limit still fails and closes nothing", async () => {
    await openAndEdit(1, 50);

    await expect(tabs.openPreview(note(51))).rejects.toThrow("At most 50 tabs can be open.");

    expect(paths()).toHaveLength(50);
    expect(paths()[0]).toBe(note(1));
  });
});
