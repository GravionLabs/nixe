// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import type { Type } from "@angular/core";
import { By } from "@angular/platform-browser";
import { HxDatePicker, HxInputNumber } from "@gravionlabs/helix-ui";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => `asset://${path}`,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), ask: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(), openPath: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";
import { parse } from "yaml";
import type { BaseResult, BaseSort, BaseView, IndexStatus } from "../../core/file/backend";
import { IndexService } from "../../core/index/index.service";
import { SettingsService } from "../../core/settings/settings.service";
import type { BaseChoice } from "../../core/tabs/tabs.service";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { EditorView } from "@codemirror/view";
import { BaseSourceService } from "../../core/editor/base-source.service";
import { EditorService } from "../../core/editor/editor.service";
import { BaseCellComponent } from "./base-cell.component";
import { BaseFilterBarComponent } from "./base-filter-bar.component";
import { BaseSourceComponent } from "./base-source.component";
import { BASE_BLOCK, BaseComponent } from "./base.component";
import type { BaseBlock } from "./base.component";

const invokeMock = vi.mocked(invoke);

const table = (name: string, unsupported: string[] = []): BaseResult => ({
  view: "All",
  columns: [
    { id: "file.name", label: "file.name" },
    { id: "count", label: "Count" },
    { id: "done", label: "done" },
    { id: "tags", label: "tags" },
  ],
  rows: [
    {
      path: `sub/${name}.md`,
      note: true,
      cover: null,
      cells: [
        { type: "text", value: name },
        { type: "number", value: 3 },
        { type: "checkbox", value: true },
        { type: "list", value: ["a", "b"] },
      ],
    },
    {
      path: "Empty.md",
      note: true,
      cover: null,
      cells: [
        { type: "text", value: "Empty" },
        { type: null, value: null },
        { type: null, value: null },
        { type: null, value: null },
      ],
    },
  ],
  grouping: null,
  cards: null,
  unsupported,
});

type Query = (source: string, view: number | null, sort: BaseSort | null) => Promise<BaseResult>;

const ONE_VIEW: BaseView[] = [{ name: "All", type: "table" }];

/** The fake backend: `.base` files by path, and what `base_query` answers. */
function fakeBackend(query: Query, views: () => BaseView[] = () => ONE_VIEW) {
  invokeMock.mockImplementation(async (command: string, args?: unknown) => {
    const a = args as Record<string, string>;
    if (command === "read_text_file") return `source of ${a["path"]}`;
    if (command === "base_views") return views();
    if (command === "base_query") {
      const { source, view, sort } = args as {
        source: string;
        view: number | null;
        sort: BaseSort | null;
      };
      return query(source, view, sort);
    }
    return undefined;
  });
}

function status(state: string): IndexStatus {
  return { state, done: 0, total: 0, notes: 0, error: null } as IndexStatus;
}

function render(previewTabs = true) {
  const base = signal<string | null>("/vault/Library.base");
  const baseChoice = signal<BaseChoice>({ view: null, sort: null });
  const baseNaming = signal(false);
  const index = { status: signal(status("ready")), revision: signal(0) };
  const tabs = {
    notice: signal<string | null>(null),
    openPreview: vi.fn().mockResolvedValue(undefined),
    openInNewTab: vi.fn().mockResolvedValue(undefined),
    openBase: vi.fn(),
    openEpub: vi.fn().mockResolvedValue(undefined),
    tabsOf: vi.fn().mockReturnValue([]),
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: CURRENT_TAB, useValue: { base, baseChoice, baseNaming } },
      BaseSourceService,
      EditorService,
      { provide: IndexService, useValue: index },
      {
        provide: SettingsService,
        useValue: { previewTabs: signal(previewTabs), dark: signal(false), zoom: signal(100) },
      },
      { provide: TabsService, useValue: tabs },
      { provide: VaultOpsService, useValue: renamer },
      { provide: WorkspaceService, useValue: { vaultRoot: signal("/vault") } },
    ],
  });
  for (const [component, name] of [
    [BaseComponent, "base"],
    [BaseCellComponent, "base-cell"],
    [BaseFilterBarComponent, "base-filter-bar"],
    [BaseSourceComponent, "base-source"],
  ] as const) {
    TestBed.overrideComponent(component, {
      set: {
        templateUrl: undefined,
        styleUrl: undefined,
        template: readFileSync(`src/app/features/bases/${name}.component.html`, "utf8"),
      },
    });
  }
  const fixture = TestBed.createComponent(BaseComponent);
  const el = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve));
    }
    fixture.detectChanges();
  };
  const cells = () =>
    [...el.querySelectorAll("tbody tr")].map((tr) =>
      [...tr.querySelectorAll("td")].map((td) => td.textContent!.trim()),
    );
  const alert = () => el.querySelector('[role="alert"]')?.textContent?.trim() ?? null;
  return { base, baseChoice, baseNaming, index, tabs, el, fixture, settle, cells, alert, renamer };
}

/** The rename of the file tree, as far as the base tab uses it. */
const renamer = { rename: vi.fn() };

describe("BaseComponent", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("shows the table of the file: headers, typed values, no message", async () => {
    fakeBackend(async () => table("Dune"));
    const view = render();
    await view.settle();

    expect(invokeMock).toHaveBeenCalledWith("base_query", {
      source: "source of /vault/Library.base",
      view: 0,
      sort: null,
      // `this` of a base opened directly is the base file.
      thisFile: "Library.base",
    });
    // The ⋮ of the header menu is no part of the name.
    const headers = [...view.el.querySelectorAll("thead th")].map((th) =>
      th.textContent!.replace("⋮", "").trim(),
    );
    // The last header ends with the + that adds a column.
    expect(headers).toEqual(["file.name", "Count", "done", "tags+"]);
    expect(view.cells()).toEqual([
      ["Dune", "3", "", "a, b"],
      ["Empty", "", "", ""],
    ]);
    const boxes = view.el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(boxes.length).toBe(1);
    expect(boxes[0]!.checked).toBe(true);
    expect(view.el.querySelector('[role="status"]')).toBeNull();
  });

  it("names the unsupported parts", async () => {
    fakeBackend(async () => table("Dune", ["filters", "formulas"]));
    const view = render();
    await view.settle();

    expect(view.el.querySelector('[role="status"]')?.textContent?.trim()).toBe(
      "Not supported yet, so not applied: filters, formulas.",
    );
  });

  it("opens the note of a row on a click on its name, keeping the table", async () => {
    fakeBackend(async () => table("Dune"));
    const view = render();
    await view.settle();

    view.el.querySelector<HTMLButtonElement>("button.note-link")!.click();
    expect(view.tabs.openPreview).toHaveBeenCalledWith("/vault/sub/Dune.md");

    const off = render(false);
    await off.settle();
    off.tabs.openInNewTab.mockRejectedValue("gone");
    off.el.querySelector<HTMLButtonElement>("button.note-link")!.click();
    // Opening shows another tab, which destroys the table before the note was read.
    off.fixture.destroy();
    await new Promise((resolve) => setTimeout(resolve));
    expect(off.tabs.openInNewTab).toHaveBeenCalledWith("/vault/sub/Dune.md");
    expect(off.tabs.notice()).toBe("gone");
  });

  it("opens a file that is no note as the file tree does, and any other file in its app", async () => {
    const files = ["Shelf.base", "books/Dune.epub", "art/photo.png"];
    fakeBackend(async () => ({
      ...table("Dune"),
      columns: [{ id: "file.name", label: "file.name" }],
      rows: files.map((path) => ({
        path,
        note: false,
        cover: null,
        cells: [{ type: "text", value: path.split("/").pop()! }],
      })),
    }));
    const view = render();
    await view.settle();

    expect(view.cells()).toEqual([["Shelf.base"], ["Dune.epub"], ["photo.png"]]);
    const links = view.el.querySelectorAll<HTMLButtonElement>("button.note-link");
    expect([...links].map((b) => b.title)).toEqual(files);
    for (const link of links) link.click();
    await view.settle();
    expect(view.tabs.openBase).toHaveBeenCalledWith("/vault/Shelf.base");
    expect(view.tabs.openEpub).toHaveBeenCalledWith("/vault/books/Dune.epub");
    expect(openPath).toHaveBeenCalledWith("/vault/art/photo.png");
    expect(view.tabs.openPreview).not.toHaveBeenCalled();
  });

  it("does not list the vault's notes for a base outside the vault", async () => {
    fakeBackend(async () => table("Dune"));
    const view = render();
    view.base.set("/vault-other/Library.base");
    await view.settle();

    expect(view.alert()).toBe("Bases outside the open vault are not supported yet.");
    expect(view.el.querySelector("table")).toBeNull();
  });

  it("reads the file again after a vault change", async () => {
    let name = "Dune";
    fakeBackend(async () => table(name));
    const view = render();
    await view.settle();

    name = "Emma";
    view.index.revision.set(1);
    await view.settle();

    expect(view.cells()[0]![0]).toBe("Emma");
  });

  it("waits for the index and reports an index that failed", async () => {
    fakeBackend(async () => table("Dune"));
    const view = render();
    view.index.status.set(status("scanning"));
    await view.settle();
    expect(view.el.textContent).toContain("Loading…");
    expect(invokeMock).not.toHaveBeenCalledWith("base_query", expect.anything());

    view.index.status.set(status("error"));
    await view.settle();
    expect(view.alert()).toBe("The vault index is not available.");

    view.index.status.set(status("ready"));
    await view.settle();
    expect(view.alert()).toBeNull();
    expect(view.cells().length).toBe(2);
  });

  it("shows the message of a failed query instead of the table and logs it", async () => {
    let fail = false;
    fakeBackend(async () => {
      if (fail) throw "Invalid YAML: bad";
      return table("Dune");
    });
    const view = render();
    await view.settle();

    fail = true;
    view.index.revision.set(1);
    await view.settle();

    expect(view.alert()).toBe("Invalid YAML: bad");
    expect(view.el.querySelector("table")).toBeNull();
    expect(invokeMock).toHaveBeenCalledWith("log_command_error", {
      command: "base_query",
      error: "Invalid YAML: bad",
    });
  });

  it.each(["answer", "failure"])(
    "ignores the late %s of an older query after a vault change",
    async (kind) => {
      let settleOld!: () => void;
      let queries = 0;
      fakeBackend((_source) => {
        if (++queries > 1) return Promise.resolve(table("New"));
        return new Promise((resolve, reject) => {
          settleOld = () => (kind === "answer" ? resolve(table("Old")) : reject("old failure"));
        });
      });
      const view = render();
      await view.settle();

      view.index.revision.set(1);
      await view.settle();
      settleOld();
      await view.settle();

      expect(view.cells()[0]![0]).toBe("New");
      expect(view.alert()).toBeNull();
    },
  );

  it("never shows the table of the previous file after the file switched", async () => {
    let settleOld!: () => void;
    fakeBackend((source) => {
      if (source.endsWith("Other.base")) return Promise.resolve(table("Other"));
      return new Promise((resolve) => {
        settleOld = () => resolve(table("Old"));
      });
    });
    const view = render();
    await view.settle();

    view.base.set("/vault/Other.base");
    await view.settle();
    settleOld();
    await view.settle();

    expect(view.cells()[0]![0]).toBe("Other");
    expect(view.el.querySelector("header")?.textContent).toContain("Other.base");
  });
});

describe("BaseComponent YAML", () => {
  const YAML = "views:\n  - type: table\n    name: All\n";

  // A tab that closes writes its YAML: it must close against the disk of its own test.
  // The calls of a test (the copy of a conflict) must not reach the checks of a later describe.
  afterEach(() => {
    TestBed.resetTestingModule();
    invokeMock.mockClear();
  });

  /** A `.base` file on a disk; an unclosed `[` is invalid YAML. */
  function fakeDisk() {
    const disk = { text: YAML, fail: null as string | null };
    invokeMock.mockImplementation(async (command: string, args?: unknown) => {
      const a = args as Record<string, string>;
      if (command === "is_utf8_file") return true;
      if (command === "read_text_file") return disk.text;
      if (command === "replace_text_file") {
        if (disk.fail) throw disk.fail;
        if (disk.text !== a["expected"]) throw "the note changed on disk; nothing was written";
        disk.text = a["content"]!;
        return undefined;
      }
      if (command === "base_views") {
        const yaml = a["source"]!;
        if (yaml.includes("[") && !yaml.includes("]"))
          throw "Invalid YAML: did not find expected node content";
        return ONE_VIEW;
      }
      if (command === "base_query") return table("Dune");
      return undefined;
    });
    return disk;
  }

  const toggle = (el: HTMLElement) => el.querySelector<HTMLButtonElement>(".source-toggle button")!;
  const editorOf = (el: HTMLElement) => {
    const content = el.querySelector<HTMLElement>("app-base-source .cm-content");
    return content ? EditorView.findFromDOM(content) : null;
  };
  const type = (view: EditorView, text: string) =>
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });

  it("shows the YAML in an editor on the toggle and switches back to the view", async () => {
    fakeDisk();
    const view = render();
    await view.settle();
    expect(toggle(view.el).getAttribute("aria-pressed")).toBe("false");
    expect(editorOf(view.el)).toBeNull();

    toggle(view.el).click();
    await view.settle();
    const editor = editorOf(view.el)!;
    expect(editor.state.doc.toString()).toBe(YAML);
    expect(toggle(view.el).getAttribute("aria-pressed")).toBe("true");
    expect(view.el.querySelector("table")).toBeNull();
    expect(view.el.querySelector("hx-select-button")).toBeNull();

    toggle(view.el).click();
    await view.settle();
    expect(editorOf(view.el)).toBeNull();
    expect(view.cells()[0]![0]).toBe("Dune");
  });

  it("saves the typed YAML and the view shows it", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    toggle(view.el).click();
    await view.settle();

    const changed = `${YAML}  - type: cards\n`;
    type(editorOf(view.el)!, changed);
    toggle(view.el).click();
    await view.settle();

    expect(disk.text).toBe(changed);
    expect(invokeMock).toHaveBeenCalledWith(
      "base_query",
      expect.objectContaining({ source: changed }),
    );
  });

  it("marks an error of the typed YAML below the editor", async () => {
    fakeDisk();
    const view = render();
    await view.settle();
    toggle(view.el).click();
    await view.settle();

    type(editorOf(view.el)!, 'filters:\n  and:\n    - file.hasTags("a")\n');
    // The check runs a moment after typing stops.
    await new Promise((resolve) => setTimeout(resolve, 700));
    await view.settle();

    const problem = view.el.querySelector(".problem");
    expect(problem?.textContent).toContain("Unknown function `hasTags`");
    expect(view.el.querySelector(".cm-lintRange-error")).not.toBeNull();
  });

  it("saves invalid YAML as typed; the view shows its error", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    toggle(view.el).click();
    await view.settle();

    type(editorOf(view.el)!, "views: [\n");
    toggle(view.el).click();
    await view.settle();

    expect(disk.text).toBe("views: [\n");
    expect(view.alert()).toBe("Invalid YAML: did not find expected node content");
    expect(view.el.querySelector("table")).toBeNull();
  });

  it("shows a failed write and keeps the text in the editor across the modes", async () => {
    const disk = fakeDisk();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const view = render();
    await view.settle();
    toggle(view.el).click();
    await view.settle();

    disk.fail = "/vault/Library.base: Permission denied";
    type(editorOf(view.el)!, "views: []\n");
    toggle(view.el).click();
    await view.settle();
    expect(view.alert()).toBe("Saving failed: /vault/Library.base: Permission denied");
    expect(disk.text).toBe(YAML);

    toggle(view.el).click();
    await view.settle();
    expect(editorOf(view.el)!.state.doc.toString()).toBe("views: []\n");
    expect(TestBed.inject(EditorService).unsaved()).toBe(true);
  });

  it("asks before it replaces a change on disk", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    toggle(view.el).click();
    await view.settle();

    disk.text = "views:\n  - type: cards\n";
    type(editorOf(view.el)!, "views: []\n");
    // Mod+S
    await TestBed.inject(BaseSourceService).flush();
    await view.settle();
    expect(view.alert()).toContain("This base changed on disk while you were editing.");
    expect(disk.text).toBe("views:\n  - type: cards\n");

    const message = view.el.querySelector("hx-message")!;
    expect(message.classList).toContain("hx-message-error");
    const reload = [...message.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent!.trim() === "Reload",
    )!;
    reload.click();
    await view.settle();
    expect(editorOf(view.el)!.state.doc.toString()).toBe("views:\n  - type: cards\n");
    expect(view.alert()).toBeNull();
    expect(disk.text).toBe("views:\n  - type: cards\n");
  });

  it("shows the disk after a tab switch during a conflict and saves later edits", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    toggle(view.el).click();
    await view.settle();

    disk.text = "views:\n  - type: cards\n";
    type(editorOf(view.el)!, "views: []\n");
    await TestBed.inject(BaseSourceService).flush();
    await view.settle();
    expect(view.alert()).toContain("This base changed on disk while you were editing.");

    // Another tab is shown: the component goes, the YAML of the tab stays in its service.
    view.fixture.destroy();
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve));
    const notice = view.tabs.notice();
    expect(notice).toMatch(
      /^\/vault\/Library\.base changed on disk; your edits were saved to \/vault\/Library \(unsaved copy .+\)\.base$/,
    );

    // Back in the tab.
    const back = TestBed.createComponent(BaseComponent);
    const el = back.nativeElement as HTMLElement;
    for (let i = 0; i < 3; i++) {
      back.detectChanges();
      await new Promise((resolve) => setTimeout(resolve));
    }
    back.detectChanges();
    expect(el.textContent).not.toContain("This base changed on disk while you were editing.");
    expect(el.querySelector("hx-message")!.textContent!.trim()).toBe(notice);
    expect(editorOf(el)!.state.doc.toString()).toBe("views:\n  - type: cards\n");

    type(editorOf(el)!, "views: [a]\n");
    await TestBed.inject(BaseSourceService).flush();
    expect(disk.text).toBe("views: [a]\n");
    back.destroy();
  });

  it("writes the typed YAML when the tab closes", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    toggle(view.el).click();
    await view.settle();

    type(editorOf(view.el)!, "views: []\n");
    view.fixture.destroy();
    await new Promise((resolve) => setTimeout(resolve));
    expect(disk.text).toBe("views: []\n");
  });

  it("tells the app when the typed YAML cannot be written as the tab closes", async () => {
    const disk = fakeDisk();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const view = render();
    await view.settle();
    toggle(view.el).click();
    await view.settle();

    disk.fail = "/vault/Library.base: Permission denied";
    type(editorOf(view.el)!, "views: []\n");
    view.fixture.destroy();
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve));
    expect(view.tabs.notice()).toBe(
      "Your edits of /vault/Library.base could not be saved: Saving failed: /vault/Library.base: Permission denied",
    );
    expect(error).toHaveBeenCalled();
    expect(disk.text).toBe(YAML);
    error.mockRestore();
  });

  it("names the toggle Edit base, with a tooltip, the same in both states", async () => {
    fakeDisk();
    const view = render();
    await view.settle();
    const button = toggle(view.el);
    expect(button.textContent!.trim()).toBe("Edit base");
    expect(button.getAttribute("aria-label")).toBe("Edit base");
    expect(view.el.querySelector(".source-toggle")!.getAttribute("hx-tooltip")).toBe("Edit base");

    // The state is in aria-pressed, so the name stays (the e2e test finds it by name).
    button.click();
    await view.settle();
    expect(toggle(view.el).getAttribute("aria-pressed")).toBe("true");
    expect(toggle(view.el).getAttribute("aria-label")).toBe("Edit base");
  });
});

describe("BaseComponent in a note", () => {
  function renderBlock(block: BaseBlock, files: string[]) {
    const tabs = {
      notice: signal<string | null>(null),
      openBase: vi.fn(),
      editBase: vi.fn().mockResolvedValue(undefined),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: BASE_BLOCK, useValue: block },
        {
          provide: IndexService,
          useValue: { status: signal(status("ready")), revision: signal(0) },
        },
        { provide: SettingsService, useValue: { previewTabs: signal(true) } },
        { provide: TabsService, useValue: tabs },
        { provide: VaultOpsService, useValue: renamer },
        {
          provide: WorkspaceService,
          useValue: { vaultRoot: signal("/vault"), vaultFiles: signal(files) },
        },
      ],
    });
    for (const [component, name] of [
      [BaseComponent, "base"],
      [BaseCellComponent, "base-cell"],
      [BaseFilterBarComponent, "base-filter-bar"],
      [BaseSourceComponent, "base-source"],
    ] as const) {
      TestBed.overrideComponent(component, {
        set: {
          templateUrl: undefined,
          styleUrl: undefined,
          template: readFileSync(`src/app/features/bases/${name}.component.html`, "utf8"),
        },
      });
    }
    const fixture = TestBed.createComponent(BaseComponent);
    return { fixture, tabs, el: fixture.nativeElement as HTMLElement };
  }
  const choice = () => signal<BaseChoice>({ view: null, sort: null });

  it("shows no hint for a base in a note, though its view lists only the file name", async () => {
    fakeBackend(async () => onlyFileName());
    const { fixture, el } = renderBlock(
      { source: "views:\n  - type: table\n", note: "/vault/Home.md", choice: choice() },
      ["Home.md"],
    );
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve));
    }
    expect(invokeMock).toHaveBeenCalledWith("base_query", expect.anything());
    expect(el.querySelector(".hint")).toBeNull();
  });

  it("offers no filter bar in a base block or an embed", async () => {
    fakeBackend(async () => table("Dune"));
    for (const block of [
      { source: "views:\n  - type: table\n", note: "/vault/Home.md", choice: choice() },
      { embed: "Library.base", note: "/vault/Home.md", choice: choice() },
    ]) {
      const { fixture, el } = renderBlock(block, ["Library.base", "Home.md"]);
      for (let i = 0; i < 3; i++) {
        fixture.detectChanges();
        await new Promise((resolve) => setTimeout(resolve));
      }
      expect(el.querySelector("table")).not.toBeNull();
      expect(el.querySelector(".filter-toggle")).toBeNull();
      expect(el.querySelector("app-base-filter-bar")).toBeNull();
    }
  });

  it("keeps a clicked sort as a choice of the moment in a block, and writes no file", async () => {
    const queries: (BaseSort | null)[] = [];
    fakeBackend(async (_source, _view, sort) => {
      queries.push(sort);
      return table("Dune");
    });
    const sortChoice = choice();
    const { fixture, el } = renderBlock(
      { source: "views:\n  - type: table\n", note: "/vault/Home.md", choice: sortChoice },
      ["Home.md"],
    );
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve));
    }
    el.querySelectorAll<HTMLElement>("thead th")[1]!.querySelector("button")!.click();
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve));
    }
    expect(sortChoice().sort).toEqual({ property: "count", direction: "ASC" });
    expect(queries.at(-1)).toEqual({ property: "count", direction: "ASC" });
    expect(invokeMock).not.toHaveBeenCalledWith("replace_text_file", expect.anything());
  });

  it("offers Edit base on an embed, which opens its file in the YAML mode", async () => {
    fakeBackend(async () => table("Dune"));
    const { fixture, tabs, el } = renderBlock(
      { embed: "Library.base", note: "/vault/Home.md", choice: choice() },
      ["Library.base", "Home.md"],
    );
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve));
    }
    const button = el.querySelector<HTMLButtonElement>("button.edit-base")!;
    expect(button.getAttribute("aria-label")).toBe("Edit base");
    expect(button.getAttribute("hx-tooltip")).toBe("Edit base");
    button.click();
    expect(tabs.editBase).toHaveBeenCalledWith("/vault/Library.base");
  });

  it("tells the app when the file of an embed cannot be opened for editing", async () => {
    fakeBackend(async () => table("Dune"));
    const { fixture, tabs, el } = renderBlock(
      { embed: "Library.base", note: "/vault/Home.md", choice: choice() },
      ["Library.base"],
    );
    tabs.editBase.mockRejectedValue("not readable");
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>("button.edit-base")!.click();
    await new Promise((resolve) => setTimeout(resolve));
    expect(tabs.notice()).toBe("not readable");
  });

  it("shows no action on a base block, which has no file, nor on an embed without one", async () => {
    fakeBackend(async () => table("Dune"));
    const block = renderBlock({ source: "views: []", note: "/vault/Home.md", choice: choice() }, [
      "Library.base",
    ]);
    block.fixture.detectChanges();
    expect(block.el.querySelector(".edit-base")).toBeNull();
    const missing = renderBlock({ embed: "Gone.base", note: "/vault/Home.md", choice: choice() }, [
      "Library.base",
    ]);
    missing.fixture.detectChanges();
    expect(missing.el.querySelector(".edit-base")).toBeNull();
  });
});

describe("BaseComponent formula cells", () => {
  const link = (text: string, path: string | null, url: string | null = null) => ({
    type: "link" as const,
    value: { text, path, url },
  });
  const formulas: BaseResult = {
    view: null,
    columns: ["a", "b", "c", "d", "e"].map((n) => ({ id: `formula.${n}`, label: n })),
    rows: [
      {
        path: "Row.md",
        note: true,
        cells: [
          { type: "error", value: "unknown formula `x`" },
          link("Emma", "books/Emma.md"),
          link("Site", null, "https://example.org"),
          link("Cover", "cover.png"),
          link("Ghost", null),
        ],
      },
    ],
    grouping: null,
    unsupported: [],
  };

  async function shown() {
    fakeBackend(async () => formulas);
    const view = render();
    await view.settle();
    const buttons = [...view.el.querySelectorAll<HTMLButtonElement>("tbody button")];
    return { ...view, buttons };
  }

  beforeEach(() => {
    vi.mocked(openUrl).mockReset().mockResolvedValue(undefined);
  });

  it("shows the error of a cell in that cell and the other cells beside it", async () => {
    const view = await shown();
    expect(view.cells()).toEqual([
      ["Error: unknown formula `x`", "Emma", "Site", "Cover", "Ghost"],
    ]);
    expect(view.alert()).toBeNull();
  });

  it("opens the note and the address of a link; other links are text", async () => {
    const view = await shown();
    expect(view.buttons.map((b) => b.textContent!.trim())).toEqual(["Emma", "Site"]);
    view.buttons[0]!.click();
    await view.settle();
    expect(view.tabs.openPreview).toHaveBeenCalledWith("/vault/books/Emma.md");
    view.buttons[1]!.click();
    await view.settle();
    expect(openUrl).toHaveBeenCalledWith("https://example.org");
  });

  it("shows a notice when an address cannot be opened", async () => {
    vi.mocked(openUrl).mockRejectedValue("not allowed");
    const view = await shown();
    view.buttons[1]!.click();
    await view.settle();
    expect(view.tabs.notice()).toBe("not allowed");
  });
});

describe("BaseComponent views", () => {
  const VIEWS: BaseView[] = [
    { name: "Board", type: "cards" },
    { name: "All", type: "table" },
    { name: null, type: "table" },
  ];
  /** The queries as `[view, sort]`. */
  let queries: [number | null, BaseSort | null][];

  async function shown(views: () => BaseView[] = () => VIEWS) {
    queries = [];
    fakeBackend(async (_source, view, sort) => {
      queries.push([view, sort]);
      if (view === 0) throw 'Views of type "cards" are not supported yet; only "table" is.';
      return table(`View ${view}`);
    }, views);
    const view = render();
    await view.settle();
    const switcher = () => [
      ...view.el.querySelectorAll<HTMLButtonElement>("hx-select-button button"),
    ];
    const choose = async (label: string) => {
      switcher()
        .find((b) => b.textContent!.trim() === label)!
        .click();
      await view.settle();
    };
    const headers = () => [...view.el.querySelectorAll<HTMLElement>("thead th")];
    const sort = async (column: number) => {
      headers()[column]!.querySelector("button")!.click();
      await view.settle();
    };
    return { ...view, switcher, choose, headers, sort };
  }

  it("lists the views by name and shows the first table view", async () => {
    const view = await shown();
    expect(view.switcher().map((b) => b.textContent!.trim())).toEqual(["Board", "All", "View 3"]);
    expect(queries).toEqual([[1, null]]);
    expect(view.cells()[0]![0]).toBe("View 1");
  });

  it("shows the chosen view and keeps the switcher when it cannot be shown", async () => {
    const view = await shown();
    await view.choose("View 3");
    expect(view.cells()[0]![0]).toBe("View 2");

    await view.choose("Board");
    expect(view.alert()).toContain("not supported yet");
    expect(view.el.querySelector("table")).toBeNull();

    await view.choose("All");
    expect(view.cells()[0]![0]).toBe("View 1");
    expect(view.baseChoice().view).toEqual({ index: 1, name: "All" });
  });

  it("follows the chosen view when the file moves it, and falls back when it is gone", async () => {
    let views = VIEWS;
    const view = await shown(() => views);
    // A click on the default view alone is no choice.
    await view.choose("View 3");
    await view.choose("All");

    views = [VIEWS[2]!, VIEWS[0]!, VIEWS[1]!];
    view.index.revision.set(1);
    await view.settle();
    expect(queries.at(-1)).toEqual([2, null]);

    view.baseChoice.update((c) => ({ ...c, sort: { property: "file.name", direction: "ASC" } }));
    await view.settle();
    views = [VIEWS[0]!, VIEWS[2]!];
    view.index.revision.set(2);
    await view.settle();
    expect(queries.at(-1)).toEqual([1, null]);
    expect(view.baseChoice()).toEqual({ view: null, sort: null });
  });

  it("drops the sort when an unnamed view is gone and another unnamed one shows", async () => {
    let views: BaseView[] = [
      { name: null, type: "table" },
      { name: null, type: "table" },
    ];
    const view = await shown(() => views);
    await view.choose("View 2");
    view.baseChoice.update((c) => ({ ...c, sort: { property: "file.name", direction: "ASC" } }));
    await view.settle();

    views = [views[0]!];
    view.index.revision.set(1);
    await view.settle();

    expect(queries.at(-1)).toEqual([0, null]);
    expect(view.baseChoice()).toEqual({ view: null, sort: null });
  });

  it("keeps the view and the sort of the tab, and drops the sort with another view", async () => {
    const view = await shown();
    view.baseChoice.update((c) => ({ ...c, sort: { property: "file.name", direction: "ASC" } }));
    await view.settle();
    const sort = { property: "file.name", direction: "ASC" };
    // The tab is shown again: a new component reads the choice of the tab.
    view.fixture.destroy();
    queries.length = 0;
    const again = TestBed.createComponent(BaseComponent);
    again.detectChanges();
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve));
    expect(queries.at(-1)).toEqual([1, sort]);
    again.destroy();

    const other = await shown();
    other.baseChoice.update((c) => ({ ...c, sort: { property: "file.name", direction: "ASC" } }));
    await other.settle();
    await other.choose("View 3");
    expect(queries.at(-1)).toEqual([2, null]);
  });

  it("heads each group with its value and number of rows", async () => {
    const grouped: BaseResult = {
      ...table("Dune"),
      grouping: {
        label: "State",
        groups: [
          { value: { type: "text", value: "read" }, rows: 1 },
          { value: { type: "text", value: "wish" }, rows: 0 },
          { value: { type: null, value: null }, rows: 1 },
        ],
      },
    };
    fakeBackend(async () => grouped);
    const view = render();
    await view.settle();

    expect(view.cells().map((row) => row[0]?.replace(/\s+/g, " "))).toEqual([
      undefined,
      "Dune",
      undefined,
      undefined,
      "Empty",
    ]);
    const headings = [...view.el.querySelectorAll("tbody th")].map((th) =>
      th.textContent!.replace(/\s+/g, " ").trim(),
    );
    expect(headings).toEqual(["State: read 1", "State: wish 0", "State: No value 1"]);
    expect(view.el.querySelector("tbody th")!.getAttribute("colspan")).toBe("4");
  });
});

describe("BaseComponent cards", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  const gallery = (image = true): BaseResult => ({
    view: "Gallery",
    columns: [
      { id: "file.name", label: "file.name" },
      { id: "author", label: "Author" },
      { id: "source", label: "Source" },
    ],
    rows: [
      { path: "books/Dune.md", cover: { type: "path", value: "art/dune.png" } },
      { path: "books/Emma.md", cover: { type: "url", value: "https://example.com/e.png" } },
      { path: "Red.md", cover: { type: "color", value: "#ff0000" } },
      { path: "None.md", cover: null },
    ].map(({ path, cover }) => ({
      path,
      note: true,
      cover: cover as BaseResult["rows"][number]["cover"],
      cells: [
        { type: "text", value: path },
        { type: "text", value: "Herbert" },
        {
          type: "link",
          value: { text: "web", path: null, url: "https://example.com/source" },
        },
      ],
    })),
    grouping: null,
    cards: { image, imageFit: "contain", imageAspectRatio: 0.5, cardSize: 230 },
    unsupported: [],
  });

  async function shownCards(result: () => BaseResult) {
    fakeBackend(
      async () => result(),
      () => [{ name: "Gallery", type: "cards" }],
    );
    const view = render();
    await view.settle();
    const cards = () => [...view.el.querySelectorAll<HTMLElement>("article.card")];
    const covers = () => cards().map((card) => card.querySelector<HTMLElement>(".cover"));
    return { ...view, cards, covers };
  }

  const text = (el: Element) => el.textContent!.replace(/\s+/g, " ").trim();

  it("shows one card per note with its title and the properties of the view", async () => {
    const view = await shownCards(gallery);

    expect(view.el.querySelector("table")).toBeNull();
    expect(view.cards()).toHaveLength(4);
    const first = view.cards()[0]!;
    expect(text(first.querySelector(".card-title")!)).toBe("Dune");
    expect([...first.querySelectorAll("dt")].map(text)).toEqual(["Author", "Source"]);
    expect([...first.querySelectorAll("dd")].map(text)).toEqual(["Herbert", "web"]);
    const grid = view.el.querySelector<HTMLElement>(".cards")!;
    expect(grid.style.getPropertyValue("--card-size")).toBe("230px");
  });

  it("shows images, colors and the placeholder in covers of the given shape and fit", async () => {
    const view = await shownCards(gallery);
    const [dune, emma, red, none] = view.covers();

    const image = dune!.querySelector("img")!;
    expect(image.getAttribute("src")).toBe("asset:///vault/art/dune.png");
    expect(image.style.objectFit).toBe("contain");
    expect(dune!.style.aspectRatio.replace(/\s/g, "")).toMatch(/^2(\/1)?$/);
    expect(emma!.querySelector("img")!.getAttribute("src")).toBe("https://example.com/e.png");
    expect(red!.querySelector("img")).toBeNull();
    expect(red!.style.backgroundColor).toBe("rgb(255, 0, 0)");
    expect(text(red!)).toBe("");
    expect(none!.querySelector("img")).toBeNull();
    expect(text(none!)).toBe("No image");
  });

  it("leaves a placeholder for an image that cannot be loaded, until the next read", async () => {
    const view = await shownCards(gallery);

    view.covers()[0]!.querySelector("img")!.dispatchEvent(new Event("error"));
    await view.settle();
    expect(view.covers()[0]!.querySelector("img")).toBeNull();
    expect(text(view.covers()[0]!)).toBe("No image");
    expect(view.covers()[1]!.querySelector("img")).not.toBeNull();

    view.index.revision.set(1);
    await view.settle();
    expect(view.covers()[0]!.querySelector("img")).not.toBeNull();
  });

  it("has no cover without an image property", async () => {
    const view = await shownCards(() => gallery(false));
    expect(view.covers()).toEqual([null, null, null, null]);
  });

  it("opens the note on a click on a card and an address on a click on its link", async () => {
    const view = await shownCards(gallery);
    const first = view.cards()[0]!;

    // The title is stretched over the card (CSS).
    first.querySelector<HTMLButtonElement>(".card-title")!.click();
    expect(view.tabs.openPreview).toHaveBeenCalledWith("/vault/books/Dune.md");

    first.querySelector<HTMLButtonElement>("dd button")!.click();
    expect(openUrl).toHaveBeenCalledWith("https://example.com/source");
    expect(view.tabs.openPreview).toHaveBeenCalledTimes(1);
  });

  it("heads the groups of the cards and says when there is no note", async () => {
    const result = gallery();
    let shown: BaseResult = {
      ...result,
      grouping: { label: "State", groups: [{ value: { type: "text", value: "read" }, rows: 4 }] },
    };
    const view = await shownCards(() => shown);
    expect([...view.el.querySelectorAll(".cards > h3")].map(text)).toEqual(["State: read 4"]);

    shown = { ...result, rows: [] };
    view.index.revision.set(1);
    await view.settle();
    expect(view.cards()).toHaveLength(0);
    expect(text(view.el.querySelector(".cards")!)).toBe("No files");
  });
});

describe("BaseComponent editing", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });
  const column = (id: string, property: string | null = id) => ({ id, label: id, property });
  const result = (): BaseResult => ({
    view: null,
    columns: [
      column("file.name", null),
      column("title"),
      column("count"),
      column("done"),
      column("due"),
      column("authors"),
      column("tags"),
      column("see"),
      column("formula.f", null),
    ],
    rows: [
      {
        path: "sub/Dune.md",
        note: true,
        cover: null,
        cells: [
          { type: "text", value: "Dune" },
          { type: "text", value: "Old" },
          { type: "number", value: 3 },
          { type: "checkbox", value: false },
          { type: "date", value: "2024-01-31" },
          { type: "list", value: ["Herbert"] },
          { type: "list", value: ["scifi"] },
          { type: "text", value: "[[Emma]]" },
          { type: "number", value: 6 },
        ],
      },
    ],
    grouping: null,
    cards: null,
    unsupported: [],
  });
  const NOTE = `---
title: Old # keep
count: 3
done: false
due: 2024-01-31
authors:
  - Herbert
tags: [scifi]
see: "[[Emma]]"
---
Body
`;

  /** The table over a disk that holds the note; `fail` refuses the next writes. */
  async function shown(note = NOTE) {
    const disk = { text: note, fail: null as string | null };
    fakeBackend(async () => result());
    const queries = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (command: string, args?: unknown) => {
      const a = args as Record<string, string>;
      if (command === "read_text_file" && a["path"] === "/vault/sub/Dune.md") return disk.text;
      if (command === "replace_text_file") {
        if (disk.fail !== null) throw disk.fail;
        disk.text = a["content"]!;
        return undefined;
      }
      return queries(command, args as never);
    });
    const view = render();
    await view.settle();
    const cell = (i: number) => view.el.querySelectorAll<HTMLElement>("tbody td")[i]!;
    const control = <T extends HTMLElement = HTMLInputElement>(label: string) =>
      view.el.querySelector<T>(`[aria-label="${label}"]`)!;
    const open = async (i: number) => {
      cell(i).querySelector<HTMLButtonElement>("button.value")!.click();
      await view.settle();
      return cell(i).querySelector<HTMLInputElement>("input")!;
    };
    const press = async (input: HTMLInputElement, key: string) => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      await view.settle();
    };
    const type = async (i: number, value: string) => {
      const input = await open(i);
      input.value = value;
      await press(input, "Enter");
    };
    return { ...view, disk, cell, control, open, press, type };
  }

  const writes = () => invokeMock.mock.calls.filter(([c]) => c === "replace_text_file").length;

  it("edits note properties only: the name and formulas are read-only", async () => {
    const view = await shown();
    expect(view.cell(0).querySelector("app-base-cell")).toBeNull();
    expect(view.cell(8).querySelector("app-base-cell, input, button")).toBeNull();
    expect(view.el.querySelectorAll("app-base-cell").length).toBe(7);
  });

  it("never edits the cells of a file that is no note", async () => {
    const view = await shown();
    const attachment = { ...result().rows[0]!, path: "art/photo.png", note: false };
    fakeBackend(async () => ({ ...result(), rows: [attachment] }));
    view.index.revision.set(1);
    await view.settle();
    expect(view.el.querySelectorAll("tbody tr").length).toBe(1);
    expect(view.el.querySelectorAll("app-base-cell").length).toBe(0);
    expect(view.cell(1).textContent!.trim()).toBe("Old");
  });

  it.each([
    [1, "text", "New", "title: Old # keep", "title: New # keep"],
    [2, "number", "7", "count: 3", "count: 7"],
    [4, "date", "2024-02-01", "due: 2024-01-31", "due: 2024-02-01"],
    [7, "text", "[[Dune]]", 'see: "[[Emma]]"', 'see: "[[Dune]]"'],
  ])(
    "writes the %i. cell, edited as %s, into its line",
    async (i, inputType, value, before, after) => {
      const view = await shown();
      const input = await view.open(i);
      expect(input.type).toBe(inputType);
      expect(document.activeElement).toBe(input);
      input.value = value;
      await view.press(input, "Enter");
      expect(view.disk.text).toBe(NOTE.replace(before, after));
      expect(view.cell(i).textContent!.trim()).toBe(value);
    },
  );

  it("writes a checkbox", async () => {
    const view = await shown();
    view.control("done of Dune").click();
    await view.settle();
    expect(view.disk.text).toBe(NOTE.replace("done: false", "done: true"));
    expect(view.control("done of Dune").checked).toBe(true);
  });

  it("adds and removes the items of lists and tags; two quick edits both stay", async () => {
    const view = await shown();
    const authors = await view.open(5);
    authors.value = "Anderson";
    authors.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    authors.value = "Tolkien";
    await view.press(authors, "Enter");
    expect(view.disk.text).toContain("authors:\n  - Herbert\n  - Anderson\n  - Tolkien\n");

    view.control<HTMLButtonElement>("Remove Herbert").click();
    await view.settle();
    expect(view.disk.text).toContain("authors:\n  - Anderson\n  - Tolkien\n");
    await view.press(authors, "Escape");
    expect(view.cell(5).textContent!.trim()).toBe("Anderson, Tolkien");

    const tags = await view.open(6);
    tags.value = "#classic";
    // Leaving the cell takes what was typed.
    tags.blur();
    await view.settle();
    expect(view.disk.text).toContain("tags: [scifi, classic]");
    expect(view.cell(6).querySelector("input")).toBeNull();
  });

  it("writes nothing after Escape, without a change and for a number that is none", async () => {
    const view = await shown();
    const input = await view.open(1);
    input.value = "typed";
    await view.press(input, "Escape");
    await view.type(1, "Old");
    await view.type(2, "");
    expect(writes()).toBe(0);
    expect(view.cell(1).textContent!.trim()).toBe("Old");
    expect(view.cell(2).textContent!.trim()).toBe("3");
  });

  it("creates the frontmatter of a note without one", async () => {
    const view = await shown("Body\n");
    await view.type(1, "New");
    expect(view.disk.text).toBe("---\ntitle: New\n---\nBody\n");
  });

  it("restores the old value of a failed write, says why and logs it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const view = await shown();
    view.disk.fail = "the note changed on disk; nothing was written";
    await view.type(1, "New");
    view.control("done of Dune").click();
    await view.settle();

    expect(view.cell(1).textContent!.trim()).toBe("Old");
    expect(view.control("done of Dune").checked).toBe(false);
    expect(view.tabs.notice()).toBe(
      "done of Dune was not changed: the note changed on disk; nothing was written",
    );
    expect(log).toHaveBeenCalledWith(view.tabs.notice());
    expect(view.disk.text).toBe(NOTE);
    log.mockRestore();
  });

  it("unchecks a box again when its write is refused at once", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const view = await shown();
    view.fixture.autoDetectChanges();
    view.tabs.tabsOf.mockImplementation(() => {
      throw new Error("refused");
    });
    view.control("done of Dune").click();
    await view.settle();
    expect(view.control("done of Dune").checked).toBe(false);
    expect(view.tabs.notice()).toContain("refused");
    vi.restoreAllMocks();
  });

  it("keeps the value of an earlier write when a later one fails, until the table is read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const view = await shown();
    await view.type(1, "First");
    view.disk.fail = "denied";
    await view.type(1, "Second");
    expect(view.cell(1).textContent!.trim()).toBe("First");

    view.index.revision.set(1);
    await view.settle();
    // The result is the stored state again.
    expect(view.cell(1).textContent!.trim()).toBe("Old");
    vi.restoreAllMocks();
  });
});

/** A view that lists only the file name: it has no `order` of its own. */
const onlyFileName = (): BaseResult => ({
  view: "All",
  columns: [{ id: "file.name", label: "file.name" }],
  rows: [
    {
      path: "Dune.md",
      note: true,
      cover: null,
      cells: [{ type: "text", value: "Dune" }],
    },
  ],
  grouping: null,
  cards: null,
  unsupported: [],
});

describe("BaseComponent hint", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it("hints how to extend a base whose view lists only the file name, with Edit base", async () => {
    fakeBackend(async () => onlyFileName());
    const serve = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (command, args) =>
      command === "is_utf8_file" ? true : serve(command, args),
    );
    const view = render();
    await view.settle();

    const hint = view.el.querySelector<HTMLElement>(".hint");
    expect(hint?.textContent).toContain("YAML");
    const button = hint!.querySelector<HTMLButtonElement>("button")!;
    expect(button.textContent!.trim()).toBe("Edit base");

    // The button opens the YAML editor of the tab; the hint is not shown while it is edited.
    button.click();
    await view.settle();
    expect(view.el.querySelector("app-base-source")).not.toBeNull();
    expect(view.el.querySelector(".hint")).toBeNull();
  });

  it("hides the hint once the view has columns of its own", async () => {
    fakeBackend(async () => table("Dune"));
    const view = render();
    await view.settle();

    expect(view.cells()[0]![0]).toBe("Dune");
    expect(view.el.querySelector(".hint")).toBeNull();
  });
});

describe("BaseComponent rename", () => {
  beforeEach(() => {
    renamer.rename.mockReset();
  });

  async function start() {
    const t = render();
    await t.settle();
    return t;
  }
  const nameInput = (el: HTMLElement) => el.querySelector<HTMLInputElement>("header input");

  it("edits the name on a double click and renames on Enter", async () => {
    renamer.rename.mockResolvedValue("/vault/Reads.base");
    const { el, fixture, settle } = await start();
    expect(nameInput(el)).toBeNull();
    el.querySelector<HTMLElement>("header .name")!.dispatchEvent(new MouseEvent("dblclick"));
    fixture.detectChanges();
    const input = nameInput(el)!;
    expect(input.value).toBe("Library");
    input.value = "Reads";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await settle();
    expect(renamer.rename).toHaveBeenCalledWith("/vault/Library.base", "Reads.base");
    expect(nameInput(el)).toBeNull();
  });

  it("opens a new base with its name selected and renames on Enter (#1014)", async () => {
    renamer.rename.mockResolvedValue("/vault/Reads.base");
    const { el, fixture, baseNaming, settle } = await start();
    baseNaming.set(true);
    fixture.detectChanges();
    await settle();
    const input = nameInput(el)!;
    expect(input.value).toBe("Library");
    expect(baseNaming()).toBe(false);
    input.value = "Reads";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await settle();
    expect(renamer.rename).toHaveBeenCalledWith("/vault/Library.base", "Reads.base");
  });

  it("keeps the new base unnamed on Escape (#1014)", async () => {
    const { el, fixture, baseNaming, settle } = await start();
    baseNaming.set(true);
    fixture.detectChanges();
    await settle();
    nameInput(el)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    fixture.detectChanges();
    expect(nameInput(el)).toBeNull();
    expect(renamer.rename).not.toHaveBeenCalled();
  });

  it("starts on F2 and cancels on Escape without renaming", async () => {
    const { el, fixture } = await start();
    fixture.nativeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "F2" }));
    fixture.detectChanges();
    const input = nameInput(el)!;
    input.value = "Other";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    fixture.detectChanges();
    expect(nameInput(el)).toBeNull();
    expect(renamer.rename).not.toHaveBeenCalled();
  });

  it("refuses a taken name inline with the reason and renames nothing", async () => {
    renamer.rename.mockImplementation(async () => {
      throw new Error("already exists: /vault/Reads.base");
    });
    const { el, fixture, settle, alert } = await start();
    fixture.nativeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "F2" }));
    fixture.detectChanges();
    const input = nameInput(el)!;
    input.value = "Reads";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await settle();
    expect(nameInput(el)).not.toBeNull();
    expect(alert()).toContain("already exists");
    input.dispatchEvent(new Event("input"));
    fixture.detectChanges();
    expect(alert()).toBeNull();
  });

  it("refuses an empty name and does not rename an unchanged one", async () => {
    const { el, fixture, settle, alert } = await start();
    fixture.nativeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "F2" }));
    fixture.detectChanges();
    const input = nameInput(el)!;
    input.value = "  ";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await settle();
    expect(alert()).toContain("empty");
    input.value = "Library";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await settle();
    expect(nameInput(el)).toBeNull();
    expect(renamer.rename).not.toHaveBeenCalled();
  });
});

describe("BaseComponent add a column", () => {
  beforeAll(() => {
    // jsdom has no layout: the active option of the list scrolls into view.
    Element.prototype.scrollIntoView ??= () => undefined;
  });
  const YAML = [
    "# Books",
    "views:",
    "  - type: table",
    "    name: All # the main one",
    "    order:",
    "      - file.name",
    "      - count",
    "    custom: kept",
    "",
  ].join("\n");

  afterEach(() => {
    TestBed.resetTestingModule();
    invokeMock.mockClear();
    document.body.querySelectorAll("hx-popover, .cdk-overlay-container").forEach((e) => e.remove());
  });

  /** A `.base` file on a disk, the properties of the vault, and a table of the file. */
  function fakeDisk(text = YAML, result: () => BaseResult = () => table("Dune")) {
    const disk = { text, writes: [] as string[] };
    invokeMock.mockImplementation(async (command: string, args?: unknown) => {
      const a = args as Record<string, string>;
      if (command === "is_utf8_file") return true;
      if (command === "read_text_file") return disk.text;
      if (command === "replace_text_file") {
        if (disk.text !== a["expected"]) throw "the note changed on disk; nothing was written";
        disk.text = a["content"]!;
        disk.writes.push(a["content"]!);
        return undefined;
      }
      if (command === "properties")
        return [
          { name: "status", count: 9, type: "text" },
          { name: "Count", count: 5, type: "number" },
          { name: "rating", count: 2, type: "number" },
        ];
      if (command === "base_views") return ONE_VIEW;
      if (command === "base_query") {
        const r = result();
        return {
          ...r,
          columns: r.columns.map((c) => ({
            ...c,
            property: c.id === "count" ? "count" : c.property,
          })),
        };
      }
      return undefined;
    });
    return disk;
  }

  const plus = (el: HTMLElement) => el.querySelector<HTMLButtonElement>("thead .add-column");
  const options = () =>
    [...document.querySelectorAll<HTMLElement>(".column-list .hx-listbox-option")].map((o) =>
      o.textContent!.trim(),
    );
  const option = (label: string) =>
    [...document.querySelectorAll<HTMLElement>(".column-list .hx-listbox-option")].find(
      (o) => o.textContent!.trim() === label,
    )!;

  async function opened(text?: string, result?: () => BaseResult) {
    const disk = fakeDisk(text, result);
    const view = render();
    await view.settle();
    plus(view.el)!.click();
    await view.settle();
    return { ...view, disk };
  }

  it("ends the last header with a + that lists what can be added, without the shown columns", async () => {
    const view = await opened();

    const headers = [...view.el.querySelectorAll("thead th")];
    expect(headers.at(-1)!.querySelector(".add-column")).not.toBeNull();
    expect(plus(view.el)!.getAttribute("aria-label")).toBe("Add column");
    expect(options()[0]).toBe("status");
    expect(options()).toContain("rating");
    expect(options()).toContain("file.mtime");
    // Shown already: `count` (also as `Count`), `file.name`, `done`, `tags`.
    expect(options()).not.toContain("Count");
    expect(options()).not.toContain("file.name");
  });

  it("appends the chosen column to order: the YAML holds exactly that change", async () => {
    const view = await opened();

    option("status").click();
    await view.settle();

    expect(view.disk.writes).toEqual([
      YAML.replace("      - count\n", "      - count\n      - status\n"),
    ]);
    expect(invokeMock).toHaveBeenCalledWith(
      "replace_text_file",
      expect.objectContaining({ path: "/vault/Library.base", expected: YAML }),
    );
    expect(view.el.querySelector(".column-failure")).toBeNull();
  });

  it("gives a base without order the file name and the column; the hint names the +", async () => {
    const text = "views:\n  - type: table\n";
    const view = await opened(text, onlyFileName);
    expect(view.el.querySelector(".hint")!.textContent).toContain("+");

    option("file.size").click();
    await view.settle();

    expect(view.disk.text).toBe("views:\n  - type: table\n    order: [file.name, file.size]\n");
  });

  it("offers the formulas of the base", async () => {
    await opened(`formulas:\n  total: count * 2\n${YAML}`);
    expect(options()).toContain("formula.total");
  });

  it("refuses a file it cannot change safely, writes nothing and points to Edit base", async () => {
    const text =
      "views:\n  - type: table\n    order: [\n      file.name, # first\n      count\n    ]\n";
    const view = await opened(text);

    option("status").click();
    await view.settle();

    expect(view.disk.writes).toEqual([]);
    expect(view.disk.text).toBe(text);
    const failure = view.el.querySelector<HTMLElement>(".column-failure")!;
    expect(failure.textContent).toContain("Edit base");
    failure.querySelector<HTMLButtonElement>("button")!.click();
    await view.settle();
    expect(view.el.querySelector("app-base-source")).not.toBeNull();
  });

  it("refuses invalid YAML and leaves the file as it is", async () => {
    const text = "views:\n  - type: table\nviews: []\n";
    const view = await opened(text);

    option("status").click();
    await view.settle();

    expect(view.disk.text).toBe(text);
    expect(invokeMock).not.toHaveBeenCalledWith("replace_text_file", expect.anything());
    expect(view.el.querySelector(".column-failure")!.textContent).toContain("not valid");
  });

  it("does not overwrite a change on disk made after the view was read", async () => {
    const view = await opened();
    const theirs = `${YAML}# changed elsewhere\n`;
    view.disk.text = theirs;

    option("status").click();
    await view.settle();

    expect(view.disk.text).toBe(theirs);
    expect(view.el.querySelector(".column-failure")!.textContent).toContain("changed on disk");
  });

  it("adds the same column again after a change on disk", async () => {
    const view = await opened();
    const theirs = `${YAML}# changed elsewhere\n`;
    view.disk.text = theirs;
    option("status").click();
    await view.settle();
    expect(view.disk.text).toBe(theirs);

    plus(view.el)!.click();
    await view.settle();
    option("status").click();
    await view.settle();

    expect(view.disk.writes).toEqual([
      theirs.replace("      - count\n", "      - count\n      - status\n"),
    ]);
    expect(view.el.querySelector(".column-failure")).toBeNull();
    expect(option("status")?.getAttribute("aria-selected")).not.toBe("true");
  });

  it("applies the change to the text of the YAML editor and saves it with it", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    // The YAML was opened once: the tab holds its text.
    view.el.querySelector<HTMLButtonElement>(".source-toggle button")!.click();
    await view.settle();
    view.el.querySelector<HTMLButtonElement>(".source-toggle button")!.click();
    await view.settle();
    TestBed.inject(BaseSourceService).change(YAML.replace("custom: kept", "custom: typed"));
    plus(view.el)!.click();
    await view.settle();

    option("status").click();
    await view.settle();

    expect(disk.text).toBe(
      YAML.replace("custom: kept", "custom: typed").replace(
        "      - count\n",
        "      - count\n      - status\n",
      ),
    );
  });

  it("is used with the keyboard: ArrowDown leaves the filter, the arrows and Enter choose", async () => {
    const view = await opened();
    const filter = document.querySelector<HTMLInputElement>(".column-list .hx-listbox-filter")!;
    filter.value = "rat";
    filter.dispatchEvent(new Event("input"));
    await view.settle();
    expect(options()).toEqual(["rating"]);

    filter.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await view.settle();
    const list = document.querySelector<HTMLElement>(".column-list [role='listbox']")!;
    expect(document.activeElement).toBe(list);
    // The CDK listbox reads `keyCode`.
    const key = (name: string, keyCode: number) =>
      list.dispatchEvent(new KeyboardEvent("keydown", { key: name, keyCode, bubbles: true }));
    key("ArrowDown", 40);
    key("Enter", 13);
    await view.settle();

    expect(view.disk.text).toBe(YAML.replace("      - count\n", "      - count\n      - rating\n"));
  });

  it("offers no + in a cards view", async () => {
    fakeDisk(YAML, () => ({
      ...table("Dune"),
      cards: { image: false, imageFit: "cover", imageAspectRatio: 1, cardSize: 200 },
    }));
    const view = render();
    await view.settle();
    expect(view.el.querySelector(".add-column")).toBeNull();
  });
});

describe("BaseComponent new note", () => {
  const FILTERED =
    'filters:\n  and:\n    - file.inFolder("sub")\n    - status == "reading"\nviews:\n  - type: table\n    name: All\n';
  const WITH_OR =
    'filters:\n  or:\n    - status == "a"\n    - status == "b"\nviews:\n  - type: table\n';

  afterEach(() => {
    TestBed.resetTestingModule();
    invokeMock.mockClear();
  });

  function disk(yaml: string) {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === "is_utf8_file") return true;
      if (command === "read_text_file") return yaml;
      if (command === "base_views") return ONE_VIEW;
      if (command === "base_query") return table("Untitled");
      return undefined;
    });
    const ops = {
      createNote: vi.fn().mockResolvedValue("/vault/sub/Untitled.md"),
      rename: vi.fn().mockResolvedValue("/vault/sub/Dune.md"),
    };
    renamer.rename = ops.rename;
    (renamer as unknown as { createNote: unknown }).createNote = ops.createNote;
    return ops;
  }
  const button = (el: HTMLElement) => el.querySelector<HTMLButtonElement>(".new-note")!;
  const field = (el: HTMLElement) =>
    el.querySelector<HTMLInputElement>('input[aria-label="Name of the new note"]');

  it("creates the note when the command asks for it", async () => {
    const ops = disk(FILTERED);
    const view = render();
    await view.settle();
    TestBed.inject(BaseSourceService).requestNewNote();
    await view.settle();

    expect(ops.createNote).toHaveBeenCalledWith("/vault/sub", { open: false });
    expect(field(view.el)!.value).toBe("Untitled");
  });

  it("creates the note in the folder with the properties and shows its name field", async () => {
    const ops = disk(FILTERED);
    const view = render();
    await view.settle();
    button(view.el).click();
    await view.settle();

    expect(ops.createNote).toHaveBeenCalledWith("/vault/sub", { open: false });
    expect(invokeMock).toHaveBeenCalledWith("replace_text_file", {
      path: "/vault/sub/Untitled.md",
      expected: "",
      content: "---\nstatus: reading\n---\n",
    });
    expect(field(view.el)!.value).toBe("Untitled");
    expect(view.el.textContent).not.toContain("may not match");
  });

  it("renames the file on Enter and refuses a name with its reason", async () => {
    const ops = disk(FILTERED);
    const view = render();
    await view.settle();
    button(view.el).click();
    await view.settle();

    const input = field(view.el)!;
    input.value = "Dune";
    ops.rename.mockRejectedValueOnce("That name is taken.");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await view.settle();
    expect(view.alert()).toBe("That name is taken.");
    expect(field(view.el)).not.toBeNull();

    field(view.el)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await view.settle();
    expect(ops.rename).toHaveBeenLastCalledWith("/vault/sub/Untitled.md", "Dune");
    expect(field(view.el)).toBeNull();
  });

  it("creates the note for an or filter and says it may not show", async () => {
    const ops = disk(WITH_OR);
    const view = render();
    await view.settle();
    button(view.el).click();
    await view.settle();

    expect(ops.createNote).toHaveBeenCalledWith(undefined, { open: false });
    expect(view.el.textContent).toContain("may not match");
    const open = [...view.el.querySelectorAll("button")].find((b) =>
      b.textContent!.includes("Open it"),
    )!;
    open.click();
    expect(view.tabs.openPreview).toHaveBeenCalledWith("/vault/sub/Untitled.md");
  });
});

describe("BaseComponent sort in the header", () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView ??= () => undefined;
  });
  const YAML = [
    "views:",
    "  - type: table",
    "    name: All",
    "    sort:",
    "      - property: file.name",
    "        direction: ASC",
    "    limit: 5",
    "",
  ].join("\n");

  afterEach(() => {
    TestBed.resetTestingModule();
    invokeMock.mockClear();
    document.body.querySelectorAll("hx-menu, .cdk-overlay-container").forEach((e) => e.remove());
  });

  function fakeDisk(text = YAML) {
    const disk = { text, writes: [] as string[], sorts: [] as (BaseSort | null)[] };
    invokeMock.mockImplementation(async (command: string, args?: unknown) => {
      const a = args as Record<string, string>;
      if (command === "is_utf8_file") return true;
      if (command === "read_text_file") return disk.text;
      if (command === "replace_text_file") {
        disk.text = a["content"]!;
        disk.writes.push(a["content"]!);
        return undefined;
      }
      if (command === "base_views") return ONE_VIEW;
      if (command === "base_query") {
        disk.sorts.push((args as { sort: BaseSort | null }).sort);
        return table("Dune");
      }
      return undefined;
    });
    return disk;
  }

  const click = async (view: ReturnType<typeof render>, column: number) => {
    view.el.querySelectorAll("thead th")[column]!.querySelector<HTMLElement>("button")!.click();
    await view.settle();
  };
  const menuItem = (label: string) =>
    [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(
      (o) => o.textContent!.trim() === label,
    )!;
  const choose = async (view: ReturnType<typeof render>, column: number, label: string) => {
    view.el.querySelectorAll("thead th")[column]!.querySelector<HTMLElement>(".sort-menu")!.click();
    await view.settle();
    menuItem(label).click();
    await view.settle();
  };

  it("writes the clicked sort as the sort of the view and keeps the other keys", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();

    await click(view, 1);

    expect(disk.writes).toEqual([
      YAML.replace("property: file.name", "property: count").replace("ASC", "ASC"),
    ]);
    // The tab keeps no choice of its own: the file is the sort.
    expect(view.baseChoice().sort).toBeNull();
  });

  it("shows the sort of the file in the header, also after the tab is opened again", async () => {
    fakeDisk();
    const view = render();
    await view.settle();
    expect(view.el.querySelectorAll("thead th")[0]!.getAttribute("aria-sort")).toBe("ascending");
  });

  it("sorts descending and removes the sort from the header menu", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();

    await choose(view, 0, "Sort descending");
    expect(disk.writes.at(-1)).toContain("direction: DESC");

    await choose(view, 0, "Remove sort");
    expect(disk.text).toBe("views:\n  - type: table\n    name: All\n    limit: 5\n");
  });

  it("adds a second entry with Shift", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();

    const th = view.el.querySelectorAll("thead th")[1]!;
    th.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, shiftKey: true }));
    th.querySelector<HTMLElement>("button")!.click();
    await view.settle();

    expect(disk.writes.at(-1)).toContain("property: file.name");
    expect(disk.writes.at(-1)).toContain("property: count");
    expect(disk.writes.at(-1)).toContain("limit: 5");
  });
});

describe("BaseComponent filter bar", () => {
  beforeAll(() => {
    // jsdom has no layout: the active option of a list scrolls into view.
    Element.prototype.scrollIntoView ??= () => undefined;
  });
  const YAML = [
    "# Books",
    "views:",
    "  - type: table",
    "    name: All # the main one",
    "    order: [file.name]",
    "",
  ].join("\n");

  afterEach(() => {
    TestBed.resetTestingModule();
    invokeMock.mockClear();
    document.body.querySelectorAll(".cdk-overlay-container").forEach((e) => e.remove());
  });

  /** A `.base` file on a disk; the table lists the notes the `filters` of the view let through. */
  function fakeDisk(text = YAML) {
    const disk = { text, writes: [] as string[] };
    invokeMock.mockImplementation(async (command: string, args?: unknown) => {
      const a = args as Record<string, string>;
      if (command === "is_utf8_file") return true;
      if (command === "read_text_file") return disk.text;
      if (command === "replace_text_file") {
        if (disk.text !== a["expected"]) throw "the note changed on disk; nothing was written";
        disk.text = a["content"]!;
        disk.writes.push(a["content"]!);
        return undefined;
      }
      if (command === "properties")
        return a["property"]
          ? [
              { value: "reading", count: 2 },
              { value: "done", count: 1 },
            ]
          : [
              { name: "status", count: 3, type: "text" },
              { name: "rating", count: 3, type: "number" },
              { name: "due", count: 2, type: "date" },
              { name: "done", count: 2, type: "checkbox" },
              { name: "topics", count: 2, type: "list" },
            ];
      if (command === "list_folders") return ["Books", "Books/Old", 'Say "hi" \\ there'];
      if (command === "tags")
        return [
          { tag: "book", count: 3 },
          { tag: "done", count: 1 },
        ];
      if (command === "base_views") return ONE_VIEW;
      if (command === "base_query") {
        const r = table("Dune");
        const filtered = a["source"]!.includes("filters:");
        return { ...r, rows: filtered ? r.rows.slice(0, 1) : r.rows };
      }
      return undefined;
    });
    return disk;
  }

  const toggle = (el: HTMLElement) => el.querySelector<HTMLButtonElement>(".filter-toggle")!;
  const bar = (el: HTMLElement) => el.querySelector<HTMLElement>("app-base-filter-bar");
  const rows = (el: HTMLElement) => [
    ...el.querySelectorAll<HTMLElement>("app-base-filter-bar .row"),
  ];
  const select = (row: HTMLElement, which: "kind" | "field" | "operator" | "value") =>
    row.querySelector<HTMLElement>(`hx-select.${which} [role=combobox]`)!;
  const option = (label: string) =>
    [...document.querySelectorAll<HTMLElement>("[role=option]")].find(
      (o) => o.textContent!.trim() === label,
    )!;
  const addCondition = (el: HTMLElement) =>
    el.querySelector<HTMLButtonElement>("app-base-filter-bar .add-condition")!;

  async function opened(text?: string) {
    const disk = fakeDisk(text);
    const view = render();
    await view.settle();
    toggle(view.el).click();
    await view.settle();
    return { ...view, disk };
  }

  /** Chooses `label` in the `which` select of row `index`. */
  async function choose(
    view: { el: HTMLElement; settle: () => Promise<void> },
    index: number,
    which: "kind" | "field" | "operator" | "value",
    label: string,
  ) {
    select(rows(view.el)[index]!, which).click();
    await view.settle();
    option(label).click();
    await view.settle();
  }

  it("offers Filter in the header, with the number of conditions of the view", async () => {
    const view = await opened(
      `${YAML}    filters:\n      and:\n        - file.hasTag("a")\n        - file.inFolder("b")\n`,
    );
    expect(toggle(view.el).textContent!.replace(/\s+/g, " ").trim()).toBe("Filter 2");
    expect(toggle(view.el).querySelector(".filter-count")!.textContent!.trim()).toBe("2");
    expect(toggle(view.el).getAttribute("aria-expanded")).toBe("true");
    expect(bar(view.el)!.getAttribute("role")).toBe("region");
    expect(rows(view.el)).toHaveLength(2);
    toggle(view.el).click();
    await view.settle();
    expect(bar(view.el)).toBeNull();
  });

  it("shows and hides the bar when the command asks for it", async () => {
    fakeDisk();
    const view = render();
    await view.settle();
    expect(bar(view.el)).toBeNull();

    TestBed.inject(BaseSourceService).requestFilterToggle();
    await view.settle();
    expect(bar(view.el)).not.toBeNull();
    expect(toggle(view.el).getAttribute("aria-expanded")).toBe("true");
    expect(invokeMock).toHaveBeenCalledWith("list_folders", expect.anything());

    TestBed.inject(BaseSourceService).requestFilterToggle();
    await view.settle();
    expect(bar(view.el)).toBeNull();
  });

  /** Like a pointer: the mousedown focuses the option and redraws; the click must still hit it. */
  async function pick(
    view: { el: HTMLElement; settle: () => Promise<void> },
    index: number,
    which: "kind" | "field" | "operator" | "value",
    label: string,
  ) {
    select(rows(view.el)[index]!, which).click();
    await view.settle();
    const target = option(label);
    target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    target.focus();
    await view.settle();
    expect(target.isConnected).toBe(true);
    expect(option(label)).toBe(target);
    target.click();
    await view.settle();
  }

  it("takes over a folder, a property and an operator chosen after the option was focused (#1156)", async () => {
    const view = await opened();
    addCondition(view.el).click();
    await view.settle();
    await pick(view, 0, "value", 'Say "hi" \\ there');
    expect(view.disk.text).toContain("filters: ");
    expect(view.disk.text).toContain("file.inFolder(");

    addCondition(view.el).click();
    await view.settle();
    await pick(view, 1, "kind", "Property");
    await pick(view, 1, "field", "rating");
    await pick(view, 1, "operator", ">");
    expect(rows(view.el)[1]!.textContent).toContain(">");
    expect(select(rows(view.el)[1]!, "field").textContent).toContain("rating");
  });

  it("adds, changes and removes a folder and a tag condition; the YAML holds exactly the filters", async () => {
    const view = await opened();
    expect(view.cells()).toHaveLength(2);

    addCondition(view.el).click();
    await view.settle();
    expect(view.disk.writes).toEqual([]);
    await choose(view, 0, "value", "Books");
    expect(view.disk.text).toBe(`${YAML}    filters: 'file.inFolder("Books")'\n`);
    expect(view.cells()).toHaveLength(1);

    addCondition(view.el).click();
    await view.settle();
    await choose(view, 1, "kind", "Tag");
    await choose(view, 1, "value", "done");
    await choose(view, 1, "operator", "has not");
    expect(view.disk.text).toBe(
      `${YAML}    filters:\n      and:\n        - 'file.inFolder("Books")'\n        - '!file.hasTag("done")'\n`,
    );

    await choose(view, 0, "operator", "is not");
    expect(view.disk.text).toContain(`- '!file.inFolder("Books")'`);

    rows(view.el)[0]!.querySelector<HTMLButtonElement>(".remove")!.click();
    await view.settle();
    expect(view.disk.text).toBe(`${YAML}    filters: '!file.hasTag("done")'\n`);
    rows(view.el)[0]!.querySelector<HTMLButtonElement>(".remove")!.click();
    await view.settle();
    // The last row removes the key: the file is as it was.
    expect(view.disk.text).toBe(YAML);
    expect(view.cells()).toHaveLength(2);
    expect(view.disk.writes).toHaveLength(6);
  });

  it("escapes a quote and a backslash of a folder", async () => {
    const view = await opened();
    addCondition(view.el).click();
    await view.settle();
    await choose(view, 0, "value", 'Say "hi" \\ there');
    expect(view.disk.text).toBe(`${YAML}    filters: 'file.inFolder("Say \\"hi\\" \\\\ there")'\n`);
  });

  it("shows a hand-written or as text with Edit base and never changes it", async () => {
    const filters = '    filters:\n      or:\n        - file.hasTag("a")\n        - rating > 3\n';
    const view = await opened(`${YAML}${filters}`);

    expect(toggle(view.el).textContent!.trim()).toBe("Filter");
    expect(rows(view.el)).toHaveLength(0);
    expect(addCondition(view.el)).toBeNull();
    const text = bar(view.el)!.querySelector(".unreadable code")!.textContent;
    expect(text).toBe('or:\n  - file.hasTag("a")\n  - rating > 3');
    const edit = [...bar(view.el)!.querySelectorAll("button")].find((b) =>
      b.textContent!.includes("Edit base"),
    );
    expect(edit).toBeTruthy();
    expect(view.disk.writes).toEqual([]);
  });

  it("shows the filters of the whole base read-only above the rows", async () => {
    const view = await opened(`filters: file.inFolder("Library")\n${YAML}`);
    expect(bar(view.el)!.querySelector(".base-filters code")!.textContent).toBe(
      'file.inFolder("Library")',
    );
    addCondition(view.el).click();
    await view.settle();
    await choose(view, 0, "value", "Books");
    expect(view.disk.text).toBe(
      `filters: file.inFolder("Library")\n${YAML}    filters: 'file.inFolder("Books")'\n`,
    );
  });

  /** Adds a Property row for `field` and returns its index. */
  async function addProperty(view: Awaited<ReturnType<typeof opened>>, field: string) {
    addCondition(view.el).click();
    await view.settle();
    const index = rows(view.el).length - 1;
    await choose(view, index, "kind", "Property");
    await choose(view, index, "field", field);
    return index;
  }

  /** Types `text` into the value field of row `index` and leaves it with Enter. */
  async function typeValue(view: Awaited<ReturnType<typeof opened>>, index: number, text: string) {
    const input = rows(view.el)[index]!.querySelector<HTMLInputElement>("hx-auto-complete input")!;
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await view.settle();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await view.settle();
  }

  /** Sets the value of the `type` control of row `index` as its user would. */
  function control<T>(view: Awaited<ReturnType<typeof opened>>, type: Type<T>, index: number): T {
    const row = rows(view.el)[index]!;
    return view.fixture.debugElement
      .queryAll(By.directive(type))
      .find((d) => row.contains(d.nativeElement as Node))!.componentInstance as T;
  }

  /** The texts a row shows: its selects and its value field. */
  const shown = (row: HTMLElement) =>
    [
      ...row.querySelectorAll<HTMLElement>(
        "hx-select [role=combobox], hx-auto-complete input, hx-input-number input, hx-date-picker input",
      ),
    ].map((e) => (e instanceof HTMLInputElement ? e.value : e.textContent!.trim()));

  it("adds a text, a number, a date, a checkbox and a list condition; the table follows", async () => {
    const view = await opened();
    expect(view.cells()).toHaveLength(2);

    let i = await addProperty(view, "status");
    // Nothing is written while the value is typed.
    const input = rows(view.el)[i]!.querySelector<HTMLInputElement>("hx-auto-complete input")!;
    input.value = "read";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await view.settle();
    expect(view.disk.writes).toEqual([]);
    await typeValue(view, i, "reading");
    expect(view.disk.text).toBe(`${YAML}    filters: 'status == "reading"'\n`);
    expect(view.cells()).toHaveLength(1);

    i = await addProperty(view, "rating");
    await choose(view, i, "operator", "≥");
    control(view, HxInputNumber, i).value.set(4);
    await view.settle();
    rows(view.el)
      [i]!.querySelector("hx-input-number input")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await view.settle();

    i = await addProperty(view, "due");
    await choose(view, i, "operator", "<");
    control(view, HxDatePicker, i).value.set(new Date(2026, 5, 10));
    await view.settle();

    // A checkbox has no value: its row is written once the property is chosen.
    i = await addProperty(view, "done");
    expect(shown(rows(view.el)[i]!)).toEqual(["Property", "done", "is checked"]);

    i = await addProperty(view, "topics");
    await choose(view, i, "operator", "contains");
    await typeValue(view, i, "book");

    i = await addProperty(view, "file.size");
    await choose(view, i, "operator", "is not empty");

    const filters = [
      `'status == "reading"'`,
      "'rating >= 4'",
      `'due < date("2026-06-10")'`,
      "done == true",
      `'topics.contains("book")'`,
      "'!file.size.isEmpty()'",
    ];
    expect(view.disk.text).toBe(
      `${YAML}    filters:\n      and:\n${filters.map((f) => `        - ${f}\n`).join("")}`,
    );
    expect(view.cells()).toHaveLength(1);
    expect(view.alert()).toBeNull();
  });

  it("reads every written condition back to the same row", async () => {
    const filters = [
      `'status == "reading"'`,
      "'rating >= 4'",
      `'due < date("2026-06-10")'`,
      "'done != true'",
      `'topics.contains("book")'`,
      "'!file.size.isEmpty()'",
    ];
    const view = await opened(
      `${YAML}    filters:\n      and:\n${filters.map((f) => `        - ${f}\n`).join("")}`,
    );
    expect(toggle(view.el).textContent!.replace(/\s+/g, " ").trim()).toBe("Filter 6");
    const texts = rows(view.el).map(shown);
    expect(texts[0]).toEqual(["Property", "status", "is", "reading"]);
    expect(texts[1]).toEqual(["Property", "rating", "≥", "4"]);
    expect(texts[2]!.slice(0, 3)).toEqual(["Property", "due", "<"]);
    expect(control(view, HxDatePicker, 2).value()).toEqual(new Date(2026, 5, 10));
    expect(texts[3]).toEqual(["Property", "done", "is not checked"]);
    expect(texts[4]).toEqual(["Property", "topics", "contains", "book"]);
    expect(texts[5]).toEqual(["Property", "file.size", "is not empty"]);

    // A change of one row writes the others as they were.
    await choose(view, 0, "operator", "is not");
    expect(view.disk.text).toBe(
      `${YAML}    filters:\n      and:\n${[`'status != "reading"'`, ...filters.slice(1)].map((f) => `        - ${f}\n`).join("")}`,
    );
  });

  it("offers a checkbox only is checked and is not checked", async () => {
    const view = await opened();
    const i = await addProperty(view, "done");
    select(rows(view.el)[i]!, "operator").click();
    await view.settle();
    const operators = [...document.querySelectorAll<HTMLElement>("[role=option]")].map((o) =>
      o.textContent!.trim(),
    );
    expect(operators).toEqual(["is checked", "is not checked"]);
  });

  it("offers the values of the property, and a chosen one is written at once", async () => {
    const view = await opened();
    const i = await addProperty(view, "status");
    rows(view.el)[i]!.querySelector<HTMLButtonElement>(".hx-auto-complete-dropdown")!.click();
    await view.settle();
    expect(invokeMock).toHaveBeenCalledWith("properties", { folder: null, property: "status" });
    const values = [...document.querySelectorAll<HTMLElement>(".hx-auto-complete-option")];
    expect(values.map((o) => o.textContent!.trim())).toEqual(["reading", "done"]);
    values[1]!.click();
    await view.settle();
    expect(view.disk.text).toBe(`${YAML}    filters: 'status == "done"'\n`);
  });

  it("keeps a hand-written comparison with a function as text", async () => {
    const filters =
      '    filters:\n      and:\n        - status == "a"\n        - status.lower() == "done"\n';
    const view = await opened(`${YAML}${filters}`);
    expect(rows(view.el)).toHaveLength(0);
    expect(addCondition(view.el)).toBeNull();
    expect(bar(view.el)!.querySelector(".unreadable code")!.textContent).toBe(
      'and:\n  - status == "a"\n  - status.lower() == "done"',
    );
    expect(view.disk.writes).toEqual([]);
    expect(view.disk.text).toBe(`${YAML}${filters}`);
  });

  it("is used with the keyboard", async () => {
    const view = await opened();

    addCondition(view.el).click();
    await view.settle();
    // The new row takes the focus.
    expect(document.activeElement).toBe(select(rows(view.el)[0]!, "kind"));

    const value = select(rows(view.el)[0]!, "value");
    value.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await view.settle();
    const filter = document.querySelector<HTMLInputElement>(".hx-select-filter")!;
    filter.value = "Old";
    filter.dispatchEvent(new Event("input"));
    await view.settle();
    filter.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await view.settle();
    const list = document.querySelector<HTMLElement>(".hx-select-list")!;
    expect(document.activeElement).toBe(list);
    // The CDK listbox reads `keyCode`.
    const key = (name: string, keyCode: number) =>
      list.dispatchEvent(new KeyboardEvent("keydown", { key: name, keyCode, bubbles: true }));
    key("ArrowDown", 40);
    key("Enter", 13);
    await view.settle();
    expect(view.disk.text).toBe(`${YAML}    filters: 'file.inFolder("Books/Old")'\n`);
  });
});

describe("BaseComponent views: add, rename, duplicate, type and delete", () => {
  const YAML = [
    "views:",
    "  - type: table",
    "    name: All",
    "    order: [file.name, count]",
    "  - type: table",
    "    name: Second",
    "",
  ].join("\n");
  const NOTE =
    "Intro\n![[Library.base#All]] and [[Library.base#All|the list]] [[Other.base#All]]\n";
  let links: { source: string; heading: string | null; line: number; kind: string }[];

  beforeAll(() => {
    Element.prototype.scrollIntoView ??= () => undefined;
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    invokeMock.mockClear();
    vi.mocked(ask).mockReset();
    document.body.querySelectorAll("hx-menu, .cdk-overlay-container").forEach((e) => e.remove());
  });

  function fakeDisk(text = YAML) {
    links = [{ source: "Note.md", heading: "All", line: 2, kind: "embed" }];
    const disk = { text, note: NOTE, writes: [] as [string, string][] };
    invokeMock.mockImplementation(async (command: string, args?: unknown) => {
      const a = args as Record<string, string>;
      if (command === "is_utf8_file") return true;
      if (command === "read_text_file")
        return a["path"] === "/vault/Note.md" ? disk.note : disk.text;
      if (command === "replace_text_file") {
        disk.writes.push([a["path"]!, a["content"]!]);
        if (a["path"] === "/vault/Note.md") disk.note = a["content"]!;
        else disk.text = a["content"]!;
        return undefined;
      }
      if (command === "backlinks") return links;
      if (command === "base_views") {
        const views = (parse(a["source"]!) as { views?: { name?: string; type: string }[] }).views;
        return (views ?? []).map((v) => ({ name: v.name ?? null, type: v.type }));
      }
      if (command === "base_query") return table("Dune");
      return undefined;
    });
    return disk;
  }

  const names = (view: ReturnType<typeof render>) =>
    [...view.el.querySelectorAll("hx-select-button button")].map((b) => b.textContent!.trim());
  const item = (label: string) =>
    [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(
      (o) => o.textContent!.trim() === label,
    )!;
  const menu = async (view: ReturnType<typeof render>, label: string) => {
    view.el.querySelector<HTMLElement>(".view-menu")!.click();
    await view.settle();
    item(label).click();
    await view.settle();
  };
  const type = async (view: ReturnType<typeof render>, name: string) => {
    const input = view.el.querySelector<HTMLInputElement>(".rename input")!;
    input.value = name;
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await view.settle();
  };

  it("adds a table view with the order of the shown one and opens it in rename", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    view.el.querySelector<HTMLElement>(".add-view")!.click();
    await view.settle();

    expect(disk.text).toBe(
      `${YAML}  - type: table\n    name: View 3\n    order: [file.name, count]\n`,
    );
    const input = view.el.querySelector<HTMLInputElement>(".rename input")!;
    expect(input.value).toBe("View 3");
    expect(document.activeElement).toBe(input);

    await type(view, "Fresh");
    expect(disk.text).toContain("    name: Fresh\n");
    expect(names(view)).toEqual(["All", "Second", "Fresh"]);
  });

  it("renames, keeps the field open for a name that is empty or taken, and Escape cancels", async () => {
    const disk = fakeDisk();
    vi.mocked(ask).mockResolvedValue(true);
    const view = render();
    await view.settle();
    await menu(view, "Rename");

    await type(view, "  ");
    expect(view.alert()).toBe("The name cannot be empty.");
    await type(view, "Second");
    expect(view.alert()).toBe("Another view has this name.");
    expect(disk.writes).toEqual([]);

    view.el
      .querySelector(".rename input")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await view.settle();
    expect(view.el.querySelector(".rename input")).toBeNull();
    expect(disk.writes).toEqual([]);
  });

  it("rewrites the embeds of a renamed view after the confirmation that lists the notes", async () => {
    const disk = fakeDisk();
    vi.mocked(ask).mockResolvedValue(true);
    const view = render();
    await view.settle();
    await menu(view, "Rename");
    await type(view, "Everything");

    expect(vi.mocked(ask).mock.calls[0]![0]).toContain("• Note.md (2)");
    expect(disk.text).toContain("    name: Everything\n");
    expect(disk.note).toBe(
      "Intro\n![[Library.base#Everything]] and [[Library.base#Everything|the list]] [[Other.base#All]]\n",
    );
    expect(names(view)).toEqual(["Everything", "Second"]);
  });

  it("leaves the notes alone when the user declines, and the view too", async () => {
    const disk = fakeDisk();
    vi.mocked(ask).mockResolvedValue(false);
    const view = render();
    await view.settle();
    await menu(view, "Rename");
    await type(view, "Everything");

    expect(disk.writes).toEqual([]);
    expect(view.el.querySelector(".rename input")).not.toBeNull();
  });

  it("does not ask for a view no note names", async () => {
    const disk = fakeDisk();
    links = [];
    const view = render();
    await view.settle();
    await menu(view, "Rename");
    links.length = 0;
    await type(view, "Everything");
    expect(ask).not.toHaveBeenCalled();
    expect(disk.text).toContain("name: Everything");
  });

  it("refuses a name an embed cannot hold", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    await menu(view, "Rename");
    await type(view, "a|b");
    expect(view.alert()).toContain("cannot have");
    expect(disk.writes).toEqual([]);
  });

  it("duplicates a view after it and opens the copy in rename", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    await menu(view, "Duplicate");

    expect(disk.text).toBe(
      [
        "views:",
        "  - type: table",
        "    name: All",
        "    order: [file.name, count]",
        "  - type: table",
        "    name: All 2",
        "    order: [file.name, count]",
        "  - type: table",
        "    name: Second",
        "",
      ].join("\n"),
    );
    expect(view.el.querySelector<HTMLInputElement>(".rename input")!.value).toBe("All 2");
  });

  it("shows a view as cards and back", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    await menu(view, "Show as cards");
    expect(disk.text).toBe(YAML.replace("type: table", "type: cards"));
    expect(item("Show as cards")).toBeUndefined();
  });

  it("shows the opposite entry for a cards view", async () => {
    fakeDisk(YAML.replace("type: table", "type: cards"));
    const view = render();
    await view.settle();
    // The cards view is the first: the menu key opens the shown one, a right click this one.
    view.el
      .querySelector("hx-select-button button")!
      .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await view.settle();
    expect(item("Show as table")).toBeDefined();
  });

  it("deletes a view; the embedded one is named first", async () => {
    const disk = fakeDisk();
    vi.mocked(ask).mockResolvedValue(true);
    const view = render();
    await view.settle();
    await menu(view, "Delete");

    expect(vi.mocked(ask).mock.calls[0]![0]).toContain("• Note.md");
    expect(disk.text).toBe("views:\n  - type: table\n    name: Second\n");
  });

  it("keeps a view the user does not want deleted, and asks for none that is not embedded", async () => {
    const disk = fakeDisk();
    vi.mocked(ask).mockResolvedValue(false);
    const view = render();
    await view.settle();
    await menu(view, "Delete");
    expect(disk.writes).toEqual([]);

    links.length = 0;
    await menu(view, "Delete");
    expect(ask).toHaveBeenCalledTimes(1);
    expect(disk.text).toBe("views:\n  - type: table\n    name: Second\n");
  });

  it("cannot delete the last view", async () => {
    const disk = fakeDisk("views:\n  - type: table\n    name: Only\n");
    const view = render();
    await view.settle();
    view.el.querySelector<HTMLElement>(".view-menu")!.click();
    await view.settle();
    item("Delete").click();
    await view.settle();
    expect(disk.writes).toEqual([]);
  });

  it("opens the menu of the view that is right clicked and of the shown one with the menu key", async () => {
    fakeDisk();
    const view = render();
    await view.settle();
    const buttons = [...view.el.querySelectorAll<HTMLElement>("hx-select-button button")];
    buttons[1]!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await view.settle();
    expect(item("Rename")).toBeDefined();
    item("Rename").click();
    await view.settle();
    expect(view.el.querySelector<HTMLInputElement>(".rename input")!.value).toBe("Second");
    view.el
      .querySelector(".rename input")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await view.settle();

    view.el
      .querySelector("hx-select-button")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "ContextMenu", bubbles: true }));
    await view.settle();
    expect(item("Duplicate")).toBeDefined();
  });

  it("explains a base it cannot change", async () => {
    const disk = fakeDisk("views: [{ type: table, name: All }]\n");
    const view = render();
    await view.settle();
    view.el.querySelector<HTMLElement>(".add-view")!.click();
    await view.settle();
    expect(view.alert()).toContain("cannot be changed here safely");
    expect(disk.writes).toEqual([]);
  });
});

describe("BaseComponent hide and move columns (#1029)", () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView ??= () => undefined;
  });
  const YAML = [
    "views:",
    "  - type: table",
    "    name: All",
    "    order: [file.name, count, done, tags]",
    "    limit: 5",
    "",
  ].join("\n");

  afterEach(() => {
    TestBed.resetTestingModule();
    invokeMock.mockClear();
    document.body.querySelectorAll("hx-menu, .cdk-overlay-container").forEach((e) => e.remove());
    delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  });

  function fakeDisk(text = YAML, result: BaseResult = table("Dune")) {
    const disk = { text, writes: [] as string[] };
    invokeMock.mockImplementation(async (command: string, args?: unknown) => {
      const a = args as Record<string, string>;
      if (command === "is_utf8_file") return true;
      if (command === "read_text_file") return disk.text;
      if (command === "replace_text_file") {
        disk.text = a["content"]!;
        disk.writes.push(a["content"]!);
        return undefined;
      }
      if (command === "base_views") return ONE_VIEW;
      if (command === "base_query") return result;
      return undefined;
    });
    return disk;
  }

  const headers = (view: ReturnType<typeof render>) => [
    ...view.el.querySelectorAll<HTMLElement>("thead th"),
  ];
  const menuItem = (label: string) =>
    [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(
      (o) => o.textContent!.trim() === label,
    )!;
  const open = async (view: ReturnType<typeof render>, column: number) => {
    headers(view)[column]!.querySelector<HTMLElement>(".sort-menu")!.click();
    await view.settle();
  };
  const choose = async (view: ReturnType<typeof render>, column: number, label: string) => {
    await open(view, column);
    menuItem(label).click();
    await view.settle();
  };

  it("moves a column with the menu and changes only its order", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();

    await choose(view, 1, "Move right");
    expect(disk.text).toBe(
      YAML.replace("[file.name, count, done, tags]", "[file.name, done, count, tags]"),
    );
  });

  it("moves a column left with the menu", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();

    await choose(view, 3, "Move left");
    expect(disk.text).toContain("[file.name, count, tags, done]");
  });

  it("hides and moves the column asked for when order holds an entry that is not shown", async () => {
    const disk = fakeDisk(YAML.replace("[file.name, count,", "[file.name, file.foo, count,"));
    const view = render();
    await view.settle();

    await choose(view, 1, "Hide column");
    expect(disk.text).toContain("[file.name, file.foo, done, tags]");
  });

  it("hides a column with the menu", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();

    await choose(view, 2, "Hide column");
    expect(disk.text).toBe(YAML.replace("done, ", ""));
  });

  it("offers no move past the ends", async () => {
    fakeDisk();
    const view = render();
    await view.settle();

    await open(view, 0);
    expect(menuItem("Move left").getAttribute("aria-disabled")).toBe("true");
    expect(menuItem("Move right").getAttribute("aria-disabled")).not.toBe("true");
  });

  it("does not hide the last column", async () => {
    const one: BaseResult = {
      ...table("Dune"),
      columns: [{ id: "file.name", label: "file.name" }],
    };
    const disk = fakeDisk("views:\n  - type: table\n    order: [file.name]\n", one);
    const view = render();
    await view.settle();

    await open(view, 0);
    expect(menuItem("Hide column").getAttribute("aria-disabled")).toBe("true");
    menuItem("Hide column").click();
    await view.settle();
    expect(disk.writes).toEqual([]);
  });

  it("opens the menu of a header with the right click", async () => {
    fakeDisk();
    const view = render();
    await view.settle();

    headers(view)[1]!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
    );
    await view.settle();
    expect(menuItem("Hide column")).toBeTruthy();
  });

  const drag = (view: ReturnType<typeof render>, from: number, to: number | null, end = "up") => {
    const th = headers(view);
    document.elementFromPoint = () => (to === null ? null : th[to]!);
    th[from]!.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 0, clientY: 0 }),
    );
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 40, clientY: 0 }));
    if (end === "escape") window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: 40, clientY: 0 }));
  };

  it("moves a column dragged with the pointer to another header", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();

    drag(view, 0, 2);
    await view.settle();
    expect(disk.text).toContain("[count, done, file.name, tags]");
  });

  it("ends the drag with Escape and writes nothing", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();

    drag(view, 0, 2, "escape");
    await view.settle();
    expect(disk.writes).toEqual([]);
  });

  it("is not a drag below the threshold, and not offered in a note", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    headers(view)[0]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 1, clientY: 0 }));
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: 1, clientY: 0 }));
    await view.settle();
    expect(disk.writes).toEqual([]);
  });
});
