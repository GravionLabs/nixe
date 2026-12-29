import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import type { ComponentFixture } from "@angular/core/testing";
import { vi } from "vitest";

import { fakeBackend as sharedBackend } from "../../../testing/fake-backend";
import type { BackendAnswers, FakeBackend } from "../../../testing/fake-backend";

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
import { BaseCardComponent } from "./base-card.component";
import { BaseCardsComponent } from "./base-cards.component";
import { BaseKanbanComponent } from "./base-kanban.component";
import { BaseCellComponent } from "./base-cell.component";
import { BaseFilterBarComponent } from "./base-filter-bar.component";
import { BaseHtmlComponent } from "./base-html.component";
import { BaseIconComponent } from "./base-icon.component";
import { BaseListComponent } from "./base-list.component";
import { BaseSourceComponent } from "./base-source.component";
import { BaseTableComponent } from "./base-table.component";
import { BaseValueComponent } from "./base-value.component";
import { BaseComponent } from "./base.component";
import { DialogService } from "../../core/dialog/dialog.service";
import { OpenerService } from "../../core/dialog/opener.service";
import { DialogFake, OpenerFake } from "../../../testing/dialog-fake";

/**
 * JIT resolves no `styleUrl`: takes the styles from the components of a base (Vitest inlines their
 * templates, `vitest.config.ts`). Call it after `configureTestingModule`, before the first component
 * is created.
 */
export function overrideBaseComponents(): void {
  for (const component of [
    BaseComponent,
    BaseCardComponent,
    BaseCardsComponent,
    BaseKanbanComponent,
    BaseCellComponent,
    BaseFilterBarComponent,
    BaseHtmlComponent,
    BaseIconComponent,
    BaseListComponent,
    BaseSourceComponent,
    BaseTableComponent,
    BaseValueComponent,
  ]) {
    TestBed.overrideComponent(component, { set: { styleUrl: undefined } });
  }
}

/** The setup of a spec of the base component; call it in `beforeAll`. */
export function initBaseTests(): void {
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

export const ONE_VIEW: BaseView[] = [{ name: "All", type: "table" }];

/**
 * The shared fake of the backend for a base: `.base` files by path, what `baseViews` and
 * `baseQuery` answer, and further `answers`, which also replace these.
 */
export function fakeBackend(
  query: Query,
  views: Views = () => ONE_VIEW,
  answers: BackendAnswers = {},
): FakeBackend {
  return sharedBackend({
    readTextFile: async (path) => `source of ${path}`,
    baseViews: async (source) => views(source),
    properties: async () => [],
    baseQuery: (source, view = null, sort = null) => query(source, view, sort),
    ...answers,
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
    answers = {} as BackendAnswers,
  } = {},
) {
  const disk = { text, others, writes: [] as string[], fail: null as string | null };
  fakeBackend(query, views, {
    isUtf8File: async () => true,
    writeTextFile: async () => undefined,
    readTextFile: async (path) =>
      path === file ? disk.text : (disk.others[path] ?? `source of ${path}`),
    replaceTextFile: async (path, expected, content) => {
      if (disk.fail !== null) throw disk.fail;
      if (path !== file) disk.others[path] = content;
      else if (disk.text !== expected) throw "the note changed on disk; nothing was written";
      else disk.text = content;
      disk.writes.push(content);
    },
    ...answers,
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
  const dialogs = new DialogFake();
  const opener = new OpenerFake();
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: CURRENT_TAB, useValue: { base, baseChoice, baseNaming } },
      { provide: DialogService, useValue: dialogs },
      { provide: OpenerService, useValue: opener },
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
      {
        provide: WorkspaceService,
        useValue: { vaultRoot: signal("/vault"), vaultFiles: signal(["books/Emma.md"]) },
      },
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
    dialogs,
    opener,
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
