// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import type { VaultGraph } from "../file/backend";
import { IndexService } from "../index/index.service";
import { SettingsService } from "../settings/settings.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import { noteGraph } from "./graph-model";
import type { GraphChoices } from "./graph-choices";
import { DEFAULT_CHOICE, GraphService, SAVE_DELAY, type GraphChoice } from "./graph.service";
import { LocalNoteService } from "./local-note.service";

/** `count` notes; only the first two link to each other, the rest are orphans. */
const vault = (count: number): VaultGraph => ({
  roots: [{ path: "/v", name: "v" }],
  nodes: Array.from({ length: count }, (_, i) => ({
    root: 0,
    path: `n${i}.md`,
    title: `n${i}`,
    kind: "note" as const,
    tags: [],
  })),
  edges: [[0, 1]],
});

describe("GraphService.filterOf", () => {
  let service: GraphService;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: IndexService,
          useValue: { status: signal({ state: "ready" }), revision: signal(0) },
        },
        { provide: WorkspaceService, useValue: {} },
        { provide: WorkspacesService, useValue: {} },
        { provide: SettingsService, useValue: { graphChoices: signal({}) } },
        { provide: LocalNoteService, useValue: { path: signal(null) } },
      ],
    });
    service = TestBed.inject(GraphService);
  });

  const withNotes = (count: number) => service.graph.set(noteGraph(vault(count)));

  it("starts with orphans on at 500 notes and off above them", () => {
    withNotes(500);
    expect(service.filterOf(DEFAULT_CHOICE).orphans).toBe(true);
    withNotes(501);
    expect(service.filterOf(DEFAULT_CHOICE).orphans).toBe(false);
  });

  it("keeps a switch by hand when the count crosses the limit", () => {
    withNotes(501);
    const choice: GraphChoice = {
      ...DEFAULT_CHOICE,
      filter: { ...DEFAULT_CHOICE.filter, orphans: true },
    };
    withNotes(500);
    expect(service.filterOf(choice).orphans).toBe(true);
    withNotes(501);
    expect(service.filterOf(choice).orphans).toBe(true);
  });

  it("reset (the default choice) resolves to the default of the current count", () => {
    withNotes(501);
    expect(service.filterOf(DEFAULT_CHOICE).orphans).toBe(false);
    withNotes(500);
    expect(service.filterOf(DEFAULT_CHOICE).orphans).toBe(true);
  });
});

describe("GraphService choices per vault (#1476)", () => {
  let service: GraphService;
  const vaultRoot = signal<string | null>("/v");
  const graphChoices = signal<GraphChoices>({});
  const graphOf = (paths: string[], tags: string[] = []): VaultGraph => ({
    roots: [{ path: vaultRoot()!, name: "v" }],
    nodes: paths.map((path) => ({ root: 0, path, title: path, kind: "note" as const, tags })),
    edges: [],
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vaultRoot.set("/v");
    graphChoices.set({});
    vi.mocked(invoke).mockReset();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: IndexService,
          useValue: { status: signal({ state: "ready" }), revision: signal(0) },
        },
        { provide: WorkspaceService, useValue: { vaultRoot } },
        {
          provide: WorkspacesService,
          useValue: { searchRoots: () => null, rootName: () => "v" },
        },
        { provide: SettingsService, useValue: { graphChoices } },
        { provide: LocalNoteService, useValue: { path: signal(null) } },
      ],
    });
    service = TestBed.inject(GraphService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Changes the choice of `tab` as the Graph tab does: the signal, then `remember`. */
  const change = (tab: object, edit: (choice: GraphChoice) => GraphChoice) => {
    const choice = service.choiceOf(tab);
    choice.update(edit);
    service.remember(tab, choice());
  };
  const narrow = (filter: Partial<GraphChoice["filter"]>) => (choice: GraphChoice) => ({
    ...choice,
    filter: { ...choice.filter, ...filter },
  });

  it("starts a new tab with the last choice, without the search text and with the panel closed", () => {
    const first = {};
    change(first, (c) => ({
      ...narrow({ hidden: ["Daily"], query: "slow", minLinks: 2 })(c),
      panel: true,
      colorBy: "tag",
      depth: 3,
    }));
    vi.advanceTimersByTime(SAVE_DELAY);
    expect(graphChoices()["/v"]).toEqual({
      filter: {
        folder: "",
        hidden: ["Daily"],
        tag: "",
        minLinks: 2,
        attachments: false,
        unresolved: false,
      },
      colorBy: "tag",
      local: false,
      depth: 3,
    });
    expect(service.choiceOf({})()).toEqual({
      ...DEFAULT_CHOICE,
      filter: { ...DEFAULT_CHOICE.filter, hidden: ["Daily"], minLinks: 2 },
      colorBy: "tag",
      depth: 3,
    });
  });

  it("writes once after a run of changes, and a tab opened meanwhile sees the newest", () => {
    const tab = {};
    change(tab, narrow({ minLinks: 1 }));
    vi.advanceTimersByTime(SAVE_DELAY - 1);
    change(tab, narrow({ minLinks: 2 }));
    expect(service.choiceOf({})().filter.minLinks).toBe(2);
    vi.advanceTimersByTime(SAVE_DELAY - 1);
    expect(graphChoices()).toEqual({});
    vi.advanceTimersByTime(1);
    expect(graphChoices()["/v"]?.filter?.minLinks).toBe(2);
  });

  it("does not write a choice that equals the saved one", () => {
    graphChoices.set({ "/v": { local: true } });
    const tab = {};
    service.remember(tab, service.choiceOf(tab)());
    vi.advanceTimersByTime(SAVE_DELAY);
    expect(graphChoices()).toEqual({ "/v": { local: true } });
  });

  it("keeps two vaults apart and never writes the old choice under the new root", () => {
    const tab = {};
    change(tab, (c) => ({ ...c, local: true }));
    vaultRoot.set("/w");
    vi.advanceTimersByTime(SAVE_DELAY);
    expect(Object.keys(graphChoices())).toEqual(["/v"]);
    expect(service.choiceOf({})()).toEqual(DEFAULT_CHOICE);
    const other = {};
    change(other, (c) => ({ ...c, depth: 4 }));
    vi.advanceTimersByTime(SAVE_DELAY);
    expect(graphChoices()["/v"]).toMatchObject({ local: true, depth: 1 });
    expect(graphChoices()["/w"]).toMatchObject({ local: false, depth: 4 });
  });

  it("saves nothing without a vault", () => {
    vaultRoot.set(null);
    change({}, (c) => ({ ...c, local: true }));
    vi.advanceTimersByTime(SAVE_DELAY);
    expect(graphChoices()).toEqual({});
  });

  it("reads a broken entry field by field and never fails", () => {
    graphChoices.set({ "/v": { filter: "nope", depth: 99, local: true } as never });
    expect(service.choiceOf({})()).toEqual({ ...DEFAULT_CHOICE, local: true });
  });

  it("drops the folders and tags the graph no longer has once it is read", async () => {
    graphChoices.set({
      "/v": { filter: { folder: "gone", hidden: ["Daily", "old"], tag: "idea", orphans: false } },
    });
    const choice = service.choiceOf({});
    expect(choice().filter).toMatchObject({ folder: "gone", hidden: ["Daily", "old"] });
    vi.mocked(invoke).mockResolvedValue(graphOf(["Daily/a.md", "b.md"]));
    await service.refresh();
    expect(choice().filter).toEqual({
      ...DEFAULT_CHOICE.filter,
      hidden: ["Daily"],
      orphans: false,
    });
    // A tab opened when the graph is there is checked at once.
    expect(service.choiceOf({})().filter.hidden).toEqual(["Daily"]);
  });

  it("checks a restored choice only once, against its own vault", async () => {
    vi.mocked(invoke).mockResolvedValue(graphOf(["work/a.md"], ["idea"]));
    await service.refresh();
    graphChoices.set({ "/w": { filter: { folder: "work" } } });
    vaultRoot.set("/w");
    const choice = service.choiceOf({});
    expect(choice().filter.folder).toBe("work");
    vi.mocked(invoke).mockResolvedValue(graphOf(["home/a.md"]));
    await service.refresh();
    expect(choice().filter.folder).toBe("");
    choice.update(narrow({ folder: "later" }));
    await service.refresh();
    expect(choice().filter.folder).toBe("later");
  });
});
