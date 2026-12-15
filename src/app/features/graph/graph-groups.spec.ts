// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import type { VaultGraph } from "../../core/file/backend";
import { GraphLayout } from "../../core/graph/graph-layout";
import { GRAPH_RENDERER, type GraphRenderer } from "../../core/graph/graph-renderer";
import { IndexService } from "../../core/index/index.service";
import { LinkPreviewService } from "../../core/preview/link-preview.service";
import { SettingsService } from "../../core/settings/settings.service";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { WorkspacesService } from "../../core/workspace/workspaces.service";
import { GRAPH_LAYOUT, GraphComponent } from "./graph.component";
import { FakeThread, note } from "./graph-test-fakes";

const renderer = {
  setGraph: vi.fn(),
  setPositions: vi.fn(),
  setDimensions: vi.fn(),
  setCamera: vi.fn(),
  fitView: vi.fn(),
  view: vi.fn(() => null),
  setView: vi.fn(),
  pick: vi.fn(() => null),
  project: vi.fn(() => null),
  scale: vi.fn(() => 0),
  onViewChange: vi.fn(),
  setEmphasis: vi.fn(),
  setColors: vi.fn(),
  setGroups: vi.fn(),
  resize: vi.fn(),
  dispose: vi.fn(),
} satisfies GraphRenderer;
const preview = { hover: vi.fn(), leave: vi.fn(), close: vi.fn() };
const openInNewTab = vi.fn();
const noteTab = (path: string | null) => ({ view: () => null, doc: { path: () => path } });
const activeTab = signal(noteTab(null));
let thread: FakeThread;
let answer: () => Promise<VaultGraph>;

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

beforeEach(() => {
  TestBed.resetTestingModule();
  vi.clearAllMocks();
  thread = new FakeThread();
  activeTab.set(noteTab(null));
  invoke
    .mockReset()
    .mockImplementation(async (command: string) =>
      command === "vault_graph" ? answer() : undefined,
    );
  TestBed.overrideComponent(GraphComponent, {
    set: {
      templateUrl: undefined,
      styleUrl: undefined,
      template: readFileSync("src/app/features/graph/graph.component.html", "utf8"),
    },
  });
  const status = { state: "ready", done: 0, total: 0, notes: 0, error: null };
  TestBed.configureTestingModule({
    providers: [
      { provide: GRAPH_RENDERER, useValue: async () => renderer },
      { provide: GRAPH_LAYOUT, useValue: () => new GraphLayout(thread.factory) },
      { provide: IndexService, useValue: { status: signal(status), revision: signal(0) } },
      {
        provide: SettingsService,
        useValue: { graphDimensions: signal(2), graphChoices: signal({}) },
      },
      { provide: TabsService, useValue: { openInNewTab, notice: signal(null), activeTab } },
      { provide: LinkPreviewService, useValue: preview },
      { provide: CURRENT_TAB, useFactory: () => ({}) },
      { provide: WorkspaceService, useValue: { vaultRoot: () => "/v" } },
      {
        provide: WorkspacesService,
        useValue: { searchRoots: signal(null), indexRevision: signal(0), rootName: () => "v" },
      },
    ],
  });
});

async function render() {
  const fixture = TestBed.createComponent(GraphComponent);
  const element = fixture.nativeElement as HTMLElement;
  // Microtasks only: the renderer, the read and the layout answer with resolved promises.
  const settle = async () => {
    for (let i = 0; i < 10; i++) {
      await Promise.resolve();
      TestBed.tick();
    }
  };
  fixture.autoDetectChanges();
  Object.defineProperties(element.querySelector(".stage")!, {
    clientWidth: { value: 200 },
    clientHeight: { value: 100 },
  });
  await settle();
  const canvas = element.querySelector("canvas")!;
  const pointer = (type: string, x: number, y: number, button = 0) => {
    const event = new MouseEvent(type, { clientX: x, clientY: y, button });
    Object.defineProperty(event, "pointerId", { value: 1 });
    canvas.dispatchEvent(event);
  };
  return { element, settle, pointer, canvas };
}

describe("GraphComponent groups (#1477)", () => {
  /** work/a → work/b → c, plus d on its own; c and d have no folder. */
  const sample = (): VaultGraph => ({
    roots: [{ path: "/v", name: "v" }],
    nodes: [note("work/a.md"), note("work/b.md"), note("c.md"), note("d.md")],
    edges: [
      [0, 1],
      [1, 2],
    ],
  });

  beforeEach(() => {
    answer = async () => sample();
  });

  /** What was drawn last: the kinds of its nodes and its edges. */
  const drawn = () => {
    const [radii, edges, kinds] = renderer.setGraph.mock.calls.at(-1)!;
    return { radii: radii as Float32Array, edges, kinds };
  };

  /** The graph with *Groups* on, laid out at `row`: 20 layout units apart on a line. */
  async function grouped(row = [-20, 0, 0, 0, 0, 0, 20, 0, 0]) {
    const view = await render();
    const toggle = async () => {
      view.element.querySelector<HTMLInputElement>("input.groups")!.click();
      await view.settle();
    };
    await toggle();
    thread.answer(row);
    await view.settle();
    const { x: cameraX, zoom } = renderer.setCamera.mock.calls.at(-1)![0];
    const at = (x: number) => 100 + (x - cameraX) * zoom;
    const click = async (x: number, button = 0) => {
      view.pointer("pointerdown", at(x), 50, button);
      view.pointer("pointerup", at(x), 50, button);
      await view.settle();
    };
    const names = () =>
      [...view.element.querySelectorAll(".name")].map((name) => name.textContent!.trim());
    const groupNames = () => [...view.element.querySelectorAll<HTMLElement>(".group-name")];
    return { ...view, toggle, at, click, names, groupNames };
  }

  it("shows a folder as one node that grows with its notes, its name and one edge to c", async () => {
    const { names, toggle } = await grouped();
    expect(drawn().kinds).toEqual(["group", "note", "note"]);
    expect(drawn().edges).toEqual([{ source: 0, target: 1 }]);
    expect(drawn().radii[0]).toBeCloseTo(4 + 1.5 * Math.SQRT2);
    // A group always says what it is, before the names of the notes.
    expect(names()[0]).toBe("work");
    // The group has the color of its folder; c and d have none.
    expect(renderer.setGroups).toHaveBeenLastCalledWith([0, -1, -1]);
    await toggle();
    expect(drawn().kinds).toEqual(["note", "note", "note", "note"]);
  });

  it("groups by folder with None, and by tag with Tag", async () => {
    answer = async () => ({
      ...sample(),
      nodes: [
        { ...note("work/a.md"), tags: ["x"] },
        note("work/b.md"),
        { ...note("c.md"), tags: ["x"] },
        note("d.md"),
      ],
    });
    const { element, settle } = await grouped();
    element.querySelector<HTMLElement>("button.filters-toggle")!.click();
    await settle();
    element.querySelector<HTMLElement>('.color-by input[value="none"]')!.click();
    await settle();
    expect(drawn().kinds).toEqual(["group", "note", "note"]);
    expect(renderer.setGroups).toHaveBeenLastCalledWith([-1, -1, -1]);
    element.querySelector<HTMLElement>('.color-by input[value="tag"]')!.click();
    await settle();
    // a and c are #x; b and d have no tag.
    expect(drawn().kinds).toEqual(["group", "note", "note"]);
    // a → b and b → c are one edge between #x and b.
    expect(drawn().edges).toEqual([{ source: 0, target: 1 }]);
  });

  it("expands a group at its place on a click, and its name or Collapse all folds it again", async () => {
    const { click, groupNames, element, settle } = await grouped();
    expect(element.querySelector(".collapse-all")).toBeNull();
    await click(-20);
    expect(drawn().kinds).toEqual(["note", "note", "note", "note"]);
    // a and b start where the group was, a little apart; c and d keep their places.
    const { positions } = thread.last.placed!;
    expect(Math.hypot(positions[0]! + 20, positions[1]!)).toBeLessThan(2);
    expect(Math.hypot(positions[3]! + 20, positions[4]!)).toBeLessThan(2);
    expect([positions[6], positions[9]]).toEqual([0, 20]);
    expect(thread.last.placed!.fixed.slice(0, 2)).toEqual([false, false]);
    expect(openInNewTab).not.toHaveBeenCalled();

    thread.answer([-30, 0, 0, -10, 0, 0, 0, 0, 0, 20, 0, 0]);
    await settle();
    expect(groupNames().map((name) => name.textContent!.trim())).toEqual(["work"]);
    groupNames()[0]!.click();
    await settle();
    expect(drawn().kinds).toEqual(["group", "note", "note"]);
    // The group starts at the mean of its notes.
    expect(Array.from(thread.last.placed!.positions.subarray(0, 3))).toEqual([-20, 0, 0]);

    // The same picture as at first, so the group is where it was.
    thread.answer([-20, 0, 0, 0, 0, 0, 20, 0, 0]);
    await settle();
    await click(-20);
    element.querySelector<HTMLElement>("button.collapse-all")!.click();
    await settle();
    expect(drawn().kinds).toEqual(["group", "note", "note"]);
    expect(element.querySelector(".collapse-all")).toBeNull();
  });

  it("emphasizes the neighbors of a hovered group, without preview or menu", async () => {
    const { at, pointer, click, settle } = await grouped();
    pointer("pointermove", at(-20), 50);
    expect(renderer.setEmphasis).toHaveBeenLastCalledWith({ nodes: [0, 1], edges: [0] });
    expect(preview.hover).not.toHaveBeenCalled();
    await click(-20, 2);
    await settle();
    expect(document.querySelectorAll("[role=menuitem]")).toHaveLength(0);
    expect(drawn().kinds).toEqual(["group", "note", "note"]);
  });

  it("is ignored by the local graph", async () => {
    activeTab.set(noteTab("/v/work/a.md"));
    const { element, settle } = await grouped();
    element.querySelector<HTMLInputElement>(".local-graph")!.click();
    await settle();
    expect(drawn().kinds).toEqual(["note", "note"]);
    expect(element.querySelector<HTMLInputElement>("input.groups")!.checked).toBe(true);
  });
});

describe("GraphComponent groups in Auto (#1478)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    answer = async () => ({
      roots: [{ path: "/v", name: "v" }],
      nodes: [note("work/a.md"), note("work/b.md"), note("c.md")],
      edges: [[0, 1]],
    });
  });
  afterEach(() => vi.useRealTimers());

  const kinds = () => renderer.setGraph.mock.calls.at(-1)![2];

  it("collapses zoomed out, expands the groups in view zoomed in and folds again", async () => {
    const { element, settle, canvas } = await render();
    for (const name of ["groups", "auto"]) {
      element.querySelector<HTMLInputElement>(`input.${name}`)!.click();
      await settle();
    }
    thread.answer([0, 0, 0, 10, 0, 0]);
    await settle();
    expect(kinds()).toEqual(["group", "note"]);
    const wheel = async (deltaY: number) => {
      canvas.dispatchEvent(new WheelEvent("wheel", { deltaY, clientX: 100, clientY: 50 }));
      await vi.advanceTimersByTimeAsync(300);
      await settle();
    };
    // Zoomed in far past GROUP_ZOOM × 1.25: the group in view opens.
    await wheel(-3000);
    expect(kinds()).toEqual(["note", "note", "note"]);
    // Zoomed out far below GROUP_ZOOM: all fold.
    await wheel(6000);
    expect(kinds()).toEqual(["group", "note"]);
  });

  it("waits for the end of a wheel turn", async () => {
    const { element, settle, canvas } = await render();
    for (const name of ["groups", "auto"]) {
      element.querySelector<HTMLInputElement>(`input.${name}`)!.click();
      await settle();
    }
    thread.answer([0, 0, 0, 10, 0, 0]);
    await settle();
    const drawn = renderer.setGraph.mock.calls.length;
    canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: -3000, clientX: 100, clientY: 50 }));
    await vi.advanceTimersByTimeAsync(100);
    expect(renderer.setGraph.mock.calls.length).toBe(drawn);
  });
});
