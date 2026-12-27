// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import type { EditorHandle } from "../../core/editor/editor.service";
import { AppActionsService } from "../../core/shell/app-actions.service";
import { SkillsService } from "../../core/skills/skills.service";
import type { Tab } from "../../core/tabs/tabs.service";
import { ACTIVE_TAB_PROVIDERS, TabsService } from "../../core/tabs/tabs.service";
import { TabOverviewComponent } from "./tab-overview.component";
import { TabOverviewService } from "./tab-overview.service";

const FILES: Record<string, string> = { "/v/Alpha.md": "# A", "/v/Beta.md": "# B" };

describe("TabOverviewComponent (#1667)", () => {
  let tabs: TabsService;
  let overview: TabOverviewService;
  const showToast = vi.fn();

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
    showToast.mockReset();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        ...ACTIVE_TAB_PROVIDERS,
        { provide: SkillsService, useValue: { skills: signal([]) } },
        { provide: AppActionsService, useValue: { showToast, showError: vi.fn() } },
      ],
    });
    TestBed.overrideComponent(TabOverviewComponent, {
      set: {
        templateUrl: undefined,
        styleUrl: undefined,
        template: readFileSync("src/app/features/tab-overview/tab-overview.component.html", "utf8"),
      },
    });
    tabs = TestBed.inject(TabsService);
    overview = TestBed.inject(TabOverviewService);
  });

  afterEach(() => document.body.replaceChildren());

  /** The overview, open, over the notes Alpha and Beta and the settings; the settings are shown. */
  async function render() {
    const empty = tabs.activeTab();
    await tabs.openPinned("/v/Alpha.md");
    await tabs.openPinned("/v/Beta.md");
    tabs.closeTab(tabs.panes()[0].id, empty.id);
    tabs.openView("settings");
    const fixture = TestBed.createComponent(TabOverviewComponent);
    overview.open();
    const settle = async () => {
      // The drawer opens from an effect once its template is there.
      fixture.detectChanges();
      TestBed.tick();
      fixture.detectChanges();
      await fixture.whenStable();
    };
    await settle();
    const rows = () => [...document.querySelectorAll<HTMLButtonElement>("button[hx-list-row]")];
    const closeOf = (title: string) =>
      document.querySelector<HTMLButtonElement>(`button.close[aria-label="Close ${title}"]`)!;
    const closeAll = () => document.querySelector<HTMLButtonElement>("button.close-all")!;
    const titles = () => tabs.panes()[0].tabs.map((t) => t.doc.path() ?? t.view());
    return { fixture, settle, rows, closeOf, closeAll, titles };
  }

  /** An editor of `tab` with typed text; `fails` keeps the write from reaching the disk. */
  function typedIn(tab: Tab, fails = false) {
    let dirty = true;
    const flush = vi.fn(async () => {
      if (!fails) dirty = false;
    });
    tab.editor.handle = {
      flush,
      dirty: () => dirty,
      topLine: () => null,
    } as unknown as EditorHandle;
    return flush;
  }

  it("lists every tab with its title and type; the shown one is current", async () => {
    const { rows } = await render();

    expect(document.querySelector("hx-list")?.getAttribute("aria-label")).toBe("Open tabs");
    expect(
      rows().map((row) => [
        row.querySelector(".hx-list-row-label")!.textContent!.trim(),
        row.querySelector(".hx-list-row-meta")!.textContent!.trim(),
      ]),
    ).toEqual([
      ["Alpha", "Note"],
      ["Beta", "Note"],
      ["Settings", "Settings"],
    ]);
    expect(rows().map((row) => row.getAttribute("aria-current"))).toEqual([null, null, "true"]);
  });

  it("a tap on a tab shows it and closes the overview", async () => {
    const { rows, settle } = await render();

    rows()[0].click();
    await settle();

    expect(tabs.activeTab().doc.path()).toBe("/v/Alpha.md");
    expect(overview.visible()).toBe(false);
  });

  it("the close action closes that tab only and the overview stays", async () => {
    const { closeOf, settle, titles, rows } = await render();

    closeOf("Beta").click();
    await vi.waitFor(() => expect(titles()).toEqual(["/v/Alpha.md", "settings"]));
    await settle();

    expect(rows()).toHaveLength(2);
    expect(overview.visible()).toBe(true);
  });

  it("close all saves a dirty tab, closes every tab and the overview", async () => {
    const { closeAll, settle, titles } = await render();
    const flush = typedIn(tabs.panes()[0].tabs[0]);

    closeAll().click();
    await vi.waitFor(() => expect(overview.visible()).toBe(false));
    await settle();

    expect(flush).toHaveBeenCalledOnce();
    expect(titles()).toEqual([null]);
    expect(showToast).not.toHaveBeenCalled();
  });

  it("close all keeps a tab whose text cannot be saved open and says so", async () => {
    const { closeAll, settle, titles, rows } = await render();
    typedIn(tabs.panes()[0].tabs[1], true);

    closeAll().click();
    await vi.waitFor(() =>
      expect(showToast).toHaveBeenCalledWith("Tabs whose text could not be saved stay open: 1"),
    );
    await settle();

    expect(titles()).toEqual(["/v/Beta.md"]);
    expect(rows()).toHaveLength(1);
    expect(overview.visible()).toBe(true);
    expect(closeAll().disabled).toBe(false);
  });

  it("closes itself when it leaves the layout", async () => {
    const { fixture } = await render();

    fixture.destroy();

    expect(overview.visible()).toBe(false);
  });
});
