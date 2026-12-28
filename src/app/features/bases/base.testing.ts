import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import type { ComponentFixture } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { invoke } from "@tauri-apps/api/core";
import { vi } from "vitest";

import { BaseSourceService } from "../../core/editor/base-source.service";
import { EditorService } from "../../core/editor/editor.service";
import type { BaseResult, BaseSort, BaseView, IndexStatus } from "../../core/file/backend";
import { IndexService } from "../../core/index/index.service";
import { ReaderTabsService } from "../../core/links/reader-tabs.service";
import { SettingsService } from "../../core/settings/settings.service";
import type { BaseChoice } from "../../core/tabs/tabs.service";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { BaseCardsComponent } from "./base-cards.component";
import { BaseCellComponent } from "./base-cell.component";
import { BaseFilterBarComponent } from "./base-filter-bar.component";
import { BaseSourceComponent } from "./base-source.component";
import { BaseValueComponent } from "./base-value.component";
import { BaseComponent } from "./base.component";

/**
 * JIT resolves no `styleUrl`: takes the styles from the components of a base (Vitest inlines their
 * templates, `vitest.config.ts`). Call it after `configureTestingModule`, before the first component
 * is created.
 */
export function overrideBaseComponents(): void {
  for (const component of [
    BaseComponent,
    BaseCardsComponent,
    BaseCellComponent,
    BaseFilterBarComponent,
    BaseSourceComponent,
    BaseValueComponent,
  ]) {
    TestBed.overrideComponent(component, { set: { styleUrl: undefined } });
  }
}

/** The setup of a spec of the base component; call it in `beforeAll`. */
export function initBaseTests(): void {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  // jsdom has no layout: the active option of a list scrolls into view.
  if (!("scrollIntoView" in Element.prototype))
    Object.assign(Element.prototype, { scrollIntoView: () => undefined });
}

export const table = (name: string, unsupported: string[] = []): BaseResult => ({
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

/** A view that lists only the file name: it has no `order` of its own. */
export const onlyFileName = (): BaseResult => ({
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

type Query = (source: string, view: number | null, sort: BaseSort | null) => Promise<BaseResult>;
type Views = (source: string) => BaseView[];
type Commands = Record<string, (args: Record<string, string>) => unknown>;

export const ONE_VIEW: BaseView[] = [{ name: "All", type: "table" }];

/**
 * The fake backend: `.base` files by path, what `base_views` and `base_query` answer, and further
 * `commands`, which also replace these. The spec mocks `@tauri-apps/api/core`.
 */
export function fakeBackend(query: Query, views: Views = () => ONE_VIEW, commands: Commands = {}) {
  vi.mocked(invoke).mockImplementation(async (command: string, args?: unknown) => {
    const a = args as Record<string, string>;
    if (command in commands) return commands[command]!(a);
    if (command === "read_text_file") return `source of ${a["path"]}`;
    if (command === "base_views") return views(a["source"]!);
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

/**
 * The fake backend over one file in memory, `file`. A write replaces only the text it expects and
 * is refused while `fail` is set; other files are those of `others`.
 */
export function fakeFile(
  text: string,
  {
    file = "/vault/Library.base",
    others = {} as Record<string, string>,
    query = (async () => table("Dune")) as Query,
    views = undefined as Views | undefined,
    commands = {} as Commands,
  } = {},
) {
  const disk = { text, others, writes: [] as string[], fail: null as string | null };
  fakeBackend(query, views, {
    is_utf8_file: () => true,
    read_text_file: (a) =>
      a["path"] === file ? disk.text : (disk.others[a["path"]!] ?? `source of ${a["path"]}`),
    replace_text_file: (a) => {
      if (disk.fail !== null) throw disk.fail;
      if (a["path"] !== file) disk.others[a["path"]!] = a["content"]!;
      else if (disk.text !== a["expected"]) throw "the note changed on disk; nothing was written";
      else disk.text = a["content"]!;
      disk.writes.push(a["content"]!);
    },
    ...commands,
  });
  return disk;
}

export function status(state: string): IndexStatus {
  return { state, done: 0, total: 0, notes: 0, error: null } as IndexStatus;
}

/** Lets the pending reads and writes answer and renders what they changed. */
export async function settle(fixture?: ComponentFixture<unknown>): Promise<void> {
  for (let i = 0; i < 3; i++) {
    fixture?.detectChanges();
    await new Promise((resolve) => setTimeout(resolve));
  }
  fixture?.detectChanges();
}

/** The rename and the new note of the file tree, as far as the base tab uses them. */
export const renamer = { rename: vi.fn(), createNote: vi.fn() };

/** The component in the tab of `/vault/Library.base`. */
export function render(previewTabs = true) {
  const base = signal<string | null>("/vault/Library.base");
  const baseChoice = signal<BaseChoice>({ view: null, sort: null });
  const baseNaming = signal(false);
  const index = { status: signal(status("ready")), revision: signal(0) };
  const tabs = {
    notice: signal<string | null>(null),
    openPreview: vi.fn().mockResolvedValue(undefined),
    openInNewTab: vi.fn().mockResolvedValue(undefined),
    openBase: vi.fn(),
    tabsOf: vi.fn().mockReturnValue([]),
  };
  const openReader = vi.fn().mockResolvedValue(undefined);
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
      { provide: ReaderTabsService, useValue: { open: openReader } },
      { provide: VaultOpsService, useValue: renamer },
      { provide: WorkspaceService, useValue: { vaultRoot: signal("/vault") } },
    ],
  });
  overrideBaseComponents();
  const fixture = TestBed.createComponent(BaseComponent);
  const el = fixture.nativeElement as HTMLElement;
  const cells = () =>
    [...el.querySelectorAll("tbody tr")].map((tr) =>
      [...tr.querySelectorAll("td")].map((td) => td.textContent!.trim()),
    );
  const alert = () => el.querySelector('[role="alert"]')?.textContent?.trim() ?? null;
  return {
    base,
    baseChoice,
    baseNaming,
    index,
    tabs,
    openReader,
    el,
    fixture,
    settle: () => settle(fixture),
    cells,
    alert,
    renamer,
  };
}

/** The entry of the open menu. */
export const menuItem = (label: string) =>
  [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(
    (o) => o.textContent!.trim() === label,
  )!;
