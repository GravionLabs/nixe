// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { HxSelect } from "@gravionlabs/helix-ui";

import type { IndexStatus, VaultGraph } from "../../core/file/backend";
import { GraphLayout, type LayoutPortFactory } from "../../core/graph/graph-layout";
import type { LayoutCommand, LayoutMessage } from "../../core/graph/graph-layout-core";
import {
  GRAPH_RENDERER,
  WebGlUnavailableError,
  type GraphRenderer,
} from "../../core/graph/graph-renderer";
import { GraphService } from "../../core/graph/graph.service";
import { LocalNoteService } from "../../core/graph/local-note.service";
import { IndexService } from "../../core/index/index.service";
import { LinkPreviewService } from "../../core/preview/link-preview.service";
import { SettingsService } from "../../core/settings/settings.service";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { WorkspacesService } from "../../core/workspace/workspaces.service";
import { GRAPH_LAYOUT, GraphComponent, QUERY_DEBOUNCE } from "./graph.component";

const note = (path: string) => ({
  root: 0,
  path,
  title: path,
  kind: "note" as const,
  tags: [],
});
const vault = (paths: string[], edges: [number, number][] = []): VaultGraph => ({
  roots: [{ path: "/v", name: "v" }],
  nodes: paths.map(note),
  edges,
});

/** A layout thread that answers only when the test says so. */
class FakeThread {
  readonly commands: LayoutCommand[] = [];
  open = 0;
  private receive: ((message: LayoutMessage) => void) | null = null;

  readonly factory: LayoutPortFactory = (receive) => {
    this.receive = receive;
    this.open++;
    return {
      send: (command) => this.commands.push(command),
      close: () => this.open--,
    };
  };

  get last() {
    return this.commands.at(-1) as Extract<LayoutCommand, { type: "start" }>;
  }

  answer(positions: number[]): void {
    this.tick(positions);
    this.rest();
  }

  tick(positions: number[]): void {
    this.receive!({ type: "tick", run: this.run, positions: new Float32Array(positions) });
  }

  rest(): void {
    this.receive!({ type: "rest", run: this.run });
  }

  /** The run of the newest command, which the layout listens to. */
  private get run(): number {
    return this.commands.at(-1)!.run;
  }
}

const renderer = {
  setGraph: vi.fn(),
  setPositions: vi.fn(),
  setDimensions: vi.fn(),
  setCamera: vi.fn(),
  fitView: vi.fn(),
  view: vi.fn(),
  setView: vi.fn(),
  pick: vi.fn(),
  project: vi.fn(),
  scale: vi.fn(),
  onViewChange: vi.fn(),
  setEmphasis: vi.fn(),
  setColors: vi.fn(),
  setGroups: vi.fn(),
  resize: vi.fn(),
  dispose: vi.fn(),
} satisfies GraphRenderer;

const status = signal<IndexStatus>({ state: "ready", done: 0, total: 0, notes: 0, error: null });
const revision = signal(0);
const graphDimensions = signal<2 | 3>(2);
const openInNewTab = vi.fn();
const openPreview = vi.fn();
const openMindMap = vi.fn();
const searchRoots = signal<{ path: string; name: string }[] | null>(null);
let tab: object;
const noteTab = (path: string | null, view: string | null = null) => ({
  view: () => view,
  doc: { path: () => path },
});
const activeTab = signal(noteTab(null));
const preview = { hover: vi.fn(), leave: vi.fn(), close: vi.fn() };
const reduceMotion = () => {
  window.matchMedia = ((query: string) => ({
    matches: query === "(prefers-reduced-motion: reduce)",
  })) as typeof window.matchMedia;
};
const notice = signal<string | null>(null);
let thread: FakeThread;
let createRenderer: ReturnType<typeof vi.fn>;
let answer: () => Promise<VaultGraph>;

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

beforeEach(() => {
  // First: this destroys the component of the test before.
  TestBed.resetTestingModule();
  vi.clearAllMocks();
  status.set({ state: "ready", done: 0, total: 0, notes: 0, error: null });
  thread = new FakeThread();
  graphDimensions.set(2);
  searchRoots.set(null);
  tab = {};
  activeTab.set(noteTab(null));
  renderer.view.mockReturnValue(null);
  renderer.pick.mockReturnValue(null);
  renderer.project.mockReturnValue(null);
  renderer.scale.mockReturnValue(0);
  vi.unstubAllGlobals();
  delete (window as { matchMedia?: unknown }).matchMedia;
  createRenderer = vi.fn().mockResolvedValue(renderer);
  answer = async () => vault(["a.md", "d/b.md"], [[0, 1]]);
  invoke.mockReset().mockImplementation(async (command: string) => {
    if (command === "vault_graph") return answer();
    return undefined;
  });
  TestBed.overrideComponent(GraphComponent, {
    set: {
      templateUrl: undefined,
      styleUrl: undefined,
      template: readFileSync("src/app/features/graph/graph.component.html", "utf8"),
    },
  });
  TestBed.configureTestingModule({
    providers: [
      { provide: GRAPH_RENDERER, useFactory: () => createRenderer },
      { provide: GRAPH_LAYOUT, useValue: () => new GraphLayout(thread.factory) },
      { provide: IndexService, useValue: { status, revision } },
      { provide: SettingsService, useValue: { graphDimensions, graphChoices: signal({}) } },
      {
        provide: TabsService,
        useValue: { openInNewTab, openPreview, openMindMap, notice, activeTab },
      },
      { provide: LinkPreviewService, useValue: preview },
      { provide: CURRENT_TAB, useFactory: () => tab },
      { provide: WorkspaceService, useValue: { vaultRoot: () => "/v" } },
      {
        provide: WorkspacesService,
        useValue: { searchRoots, indexRevision: signal(0), rootName: () => "v" },
      },
    ],
  });
});

async function render() {
  const fixture = TestBed.createComponent(GraphComponent);
  const element = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      TestBed.tick();
    }
  };
  fixture.autoDetectChanges();
  const stage = element.querySelector<HTMLElement>(".stage")!;
  Object.defineProperties(stage, {
    clientWidth: { value: 200 },
    clientHeight: { value: 100 },
  });
  await settle();
  const canvas = element.querySelector("canvas")!;
  const pointer = (type: string, x: number, y: number, button = 0, ctrlKey = false) => {
    const event = new MouseEvent(type, { clientX: x, clientY: y, button, ctrlKey });
    Object.defineProperty(event, "pointerId", { value: 1 });
    canvas.dispatchEvent(event);
  };
  const choose = async (label: "2D" | "3D") => {
    const buttons = [...element.querySelectorAll<HTMLButtonElement>("hx-select-button button")];
    buttons.find((button) => button.textContent!.trim() === label)!.click();
    await settle();
  };
  // Without the header, whose switch is there in every state.
  const text = () => element.querySelector(".stage")!.textContent!.trim();
  return { fixture, element, settle, canvas, pointer, choose, text };
}

describe("GraphComponent", () => {
  it("shows one node per note and one line per edge", async () => {
    await render();
    expect(invoke).toHaveBeenCalledWith("vault_graph", { roots: [{ path: "/v", name: "v" }] });
    const [radii, edges] = renderer.setGraph.mock.calls.at(-1)!;
    expect(radii).toHaveLength(2);
    expect(edges).toEqual([{ source: 0, target: 1 }]);
    expect(thread.last).toMatchObject({ nodeCount: 2, dimensions: 2 });
  });

  it("opens the clicked note in a new tab with the path of its root; a drag opens nothing", async () => {
    const { pointer } = await render();
    // Both nodes fit into 200 x 100 px; the camera is centered between them.
    thread.answer([-20, 0, 0, 20, 0, 0]);
    const camera = renderer.setCamera.mock.calls.at(-1)![0];
    const x = 100 + 20 * camera.zoom;

    pointer("pointerdown", x, 50);
    pointer("pointermove", x + 30, 50);
    pointer("pointermove", x, 50);
    pointer("pointerup", x, 50);
    expect(openInNewTab).not.toHaveBeenCalled();

    // The drag ended where it began, so the node is still there.
    pointer("pointerdown", x, 50);
    pointer("pointerup", x, 50);
    expect(openInNewTab).toHaveBeenCalledExactlyOnceWith("/v/d/b.md");
  });

  it("opens nothing for a click beside the nodes", async () => {
    const { pointer } = await render();
    thread.answer([-20, 0, 0, 20, 0, 0]);
    pointer("pointerdown", 100, 5);
    pointer("pointerup", 100, 5);
    expect(openInNewTab).not.toHaveBeenCalled();
  });

  it("zooms with the wheel and shows everything again with Fit", async () => {
    const { canvas, element } = await render();
    thread.answer([-20, 0, 0, 20, 0, 0]);
    const fitted = renderer.setCamera.mock.calls.at(-1)![0];
    canvas.dispatchEvent(
      new WheelEvent("wheel", { deltaY: 500, clientX: 100, clientY: 50, cancelable: true }),
    );
    expect(renderer.setCamera.mock.calls.at(-1)![0].zoom).toBeLessThan(fitted.zoom);
    element.querySelector<HTMLButtonElement>("button.fit")!.click();
    expect(renderer.setCamera.mock.calls.at(-1)![0]).toEqual(fitted);
  });

  it("reads again when the index changed; notes that stay keep their place", async () => {
    const { settle } = await render();
    thread.answer([-20, 5, 0, 20, 6, 0]);

    answer = async () => vault(["new.md", "d/b.md"]);
    revision.update((n) => n + 1);
    await settle();

    expect(thread.last.nodeCount).toBe(2);
    expect(thread.last.placed!.fixed).toEqual([false, true]);
    expect(Array.from(thread.last.placed!.positions)).toEqual([NaN, NaN, NaN, 20, 6, 0]);
    expect(thread.open).toBe(1);
  });

  it("keeps the layout when a read brings the same notes and links", async () => {
    const { settle } = await render();
    const runs = thread.commands.length;
    revision.update((n) => n + 1);
    await settle();
    expect(thread.commands).toHaveLength(runs);
  });

  it("stops the layout when the vault has no notes anymore", async () => {
    const { settle } = await render();
    answer = async () => vault([]);
    revision.update((n) => n + 1);
    await settle();
    expect(thread.open).toBe(0);
  });

  it("drops the answer of an older read", async () => {
    let finishOld!: (graph: VaultGraph) => void;
    answer = () => new Promise((resolve) => (finishOld = resolve));
    const { settle } = await render();
    answer = async () => vault(["new.md"]);
    revision.update((n) => n + 1);
    await settle();
    finishOld(vault(["old.md", "older.md"]));
    await settle();
    expect(renderer.setGraph).toHaveBeenCalledTimes(1);
    expect(thread.last.nodeCount).toBe(1);
  });

  it("shows a placeholder while the index is built", async () => {
    status.set({ state: "scanning", done: 0, total: 1, notes: 0, error: null });
    const { text } = await render();
    expect(text()).toContain("Indexing the vault…");
    expect(invoke).not.toHaveBeenCalledWith("vault_graph", expect.anything());
  });

  it("says that an empty vault has no notes", async () => {
    const error = vi.spyOn(console, "error");
    answer = async () => vault([]);
    const { text } = await render();
    expect(text()).toContain("No notes yet.");
    expect(thread.open).toBe(0);
    expect(error).not.toHaveBeenCalled();
  });

  it("offers Retry after a failed read", async () => {
    const error = vi.spyOn(console, "error");
    answer = () => Promise.reject(new Error("broken"));
    const { text, element, settle } = await render();
    expect(text()).toContain("The graph could not be read.");

    answer = async () => vault(["a.md"]);
    element.querySelector<HTMLButtonElement>(".stage button")!.click();
    await settle();
    expect(text()).toBe("Fit");
    expect(error).not.toHaveBeenCalled();
  });

  it("says that WebGL is missing", async () => {
    const error = vi.spyOn(console, "error");
    createRenderer = vi.fn().mockRejectedValue(new WebGlUnavailableError());
    const { text } = await render();
    expect(text()).toContain("The graph needs WebGL");
    expect(thread.open).toBe(0);
    expect(error).not.toHaveBeenCalled();
  });

  it("takes the colors from the variables again when the look changes", async () => {
    const { settle } = await render();
    const style = document.createElement("style");
    style.textContent = ":root { --nixe-graph-node: rgb(1, 2, 3); }";
    renderer.setColors.mockClear();
    document.head.append(style);
    await settle();
    expect(renderer.setColors).toHaveBeenCalled();
    style.remove();
  });

  it("stops the layout and disposes the renderer when the tab closes", async () => {
    const { fixture } = await render();
    expect(thread.open).toBe(1);
    fixture.destroy();
    expect(thread.open).toBe(0);
    expect(renderer.dispose).toHaveBeenCalledOnce();
  });

  it("disposes a renderer that arrives after the tab closed", async () => {
    let arrive!: (r: GraphRenderer) => void;
    createRenderer = vi.fn(() => new Promise<GraphRenderer>((resolve) => (arrive = resolve)));
    const { fixture, settle } = await render();
    fixture.destroy();
    arrive(renderer);
    await settle().catch(() => undefined);
    expect(renderer.dispose).toHaveBeenCalledOnce();
    expect(thread.open).toBe(0);
  });
});

describe("GraphComponent 2D/3D switch (#1228)", () => {
  it("lays out in 3 dimensions with the 3D camera, and back", async () => {
    const { choose } = await render();
    thread.answer([-20, 0, 0, 20, 0, 0]);

    await choose("3D");
    expect(renderer.setDimensions).toHaveBeenLastCalledWith(3, true);
    // The same simulation goes on, so from the current positions.
    expect(thread.commands.at(-1)).toMatchObject({ type: "dimensions", dimensions: 3 });
    expect(renderer.fitView).toHaveBeenCalled();
    expect(graphDimensions()).toBe(3);

    await choose("2D");
    expect(renderer.setDimensions).toHaveBeenLastCalledWith(2, true);
    expect(thread.commands.at(-1)).toMatchObject({ type: "dimensions", dimensions: 2 });
    expect(graphDimensions()).toBe(2);
    expect(thread.commands.filter((command) => command.type === "start")).toHaveLength(1);
  });

  it("starts with the last choice", async () => {
    graphDimensions.set(3);
    await render();
    expect(renderer.setDimensions).toHaveBeenCalledExactlyOnceWith(3, true);
    expect(thread.last.dimensions).toBe(3);
  });

  it("opens the node the 3D camera finds; an orbit and a right click open nothing", async () => {
    graphDimensions.set(3);
    const { pointer } = await render();
    thread.answer([-20, 0, 5, 20, 0, -5]);
    renderer.pick.mockReturnValue(1);
    renderer.setCamera.mockClear();

    pointer("pointerdown", 60, 40);
    pointer("pointermove", 90, 40);
    pointer("pointerup", 90, 40);
    pointer("pointerdown", 60, 40, 2);
    pointer("pointerup", 60, 40, 2);
    expect(openInNewTab).not.toHaveBeenCalled();
    expect(renderer.setCamera).not.toHaveBeenCalled();

    pointer("pointerdown", 60, 40);
    pointer("pointerup", 60, 40);
    expect(renderer.pick).toHaveBeenLastCalledWith(60, 40);
    expect(openInNewTab).toHaveBeenCalledExactlyOnceWith("/v/d/b.md");
  });

  it("follows the layout in 3D until the user turns the wheel, and again after Fit", async () => {
    graphDimensions.set(3);
    const { canvas, element } = await render();
    canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: 500, cancelable: true }));
    renderer.fitView.mockClear();
    thread.answer([-20, 0, 5, 20, 0, -5]);
    expect(renderer.fitView).not.toHaveBeenCalled();
    element.querySelector<HTMLButtonElement>("button.fit")!.click();
    expect(renderer.fitView).toHaveBeenCalledOnce();
  });

  it("keeps the 3D places and camera for the next Graph tab", async () => {
    graphDimensions.set(3);
    const view = { position: [1, 2, 3], target: [0, 0, 0] } as const;
    renderer.view.mockReturnValue(view);
    const first = await render();
    thread.answer([-20, 0, 5, 20, 0, -5]);
    first.canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: 5, cancelable: true }));
    first.fixture.destroy();

    await render();
    expect(renderer.setView).toHaveBeenCalledWith(view);
    expect(Array.from(thread.last.placed!.positions)).toEqual([-20, 0, 5, 20, 0, -5]);
  });

  it("does not animate the camera with reduced motion", async () => {
    reduceMotion();
    const { choose } = await render();
    await choose("3D");
    expect(renderer.setDimensions).toHaveBeenLastCalledWith(3, false);
  });

  it("with reduced motion moves notes and camera once on a switch and once at rest", async () => {
    reduceMotion();
    const { choose } = await render();
    thread.answer([-20, 0, 0, 20, 0, 0]);
    for (const [label, camera] of [
      ["3D", renderer.fitView],
      ["2D", renderer.setCamera],
    ] as const) {
      renderer.setPositions.mockClear();
      camera.mockClear();
      await choose(label);
      expect(camera).toHaveBeenCalledOnce();

      thread.tick([-30, 0, 9, 30, 0, -9]);
      thread.tick([-40, 0, 8, 40, 0, -8]);
      expect(renderer.setPositions).not.toHaveBeenCalled();
      expect(camera).toHaveBeenCalledOnce();

      thread.rest();
      expect(renderer.setPositions).toHaveBeenCalledExactlyOnceWith(
        new Float32Array([-40, 0, 8, 40, 0, -8]),
      );
      expect(camera).toHaveBeenCalledTimes(2);
    }
  });

  it("with reduced motion shows the first positions of a new graph and those at rest", async () => {
    reduceMotion();
    graphDimensions.set(3);
    await render();
    renderer.setPositions.mockClear();
    renderer.fitView.mockClear();

    thread.tick([-20, 0, 5, 20, 0, -5]);
    thread.tick([-30, 0, 5, 30, 0, -5]);
    expect(renderer.setPositions).toHaveBeenCalledOnce();
    expect(renderer.fitView).toHaveBeenCalledOnce();

    thread.rest();
    expect(renderer.setPositions).toHaveBeenLastCalledWith(
      new Float32Array([-30, 0, 5, 30, 0, -5]),
    );
    expect(renderer.fitView).toHaveBeenCalledTimes(2);
  });
});

describe("GraphComponent hover and menu (#1229)", () => {
  /** a → hub, hub → b, c is on its own. Four notes in a row, 20 layout units apart. */
  const paths = ["a.md", "hub.md", "b.md", "c.md"];
  const row = [-30, 0, 0, -10, 0, 0, 10, 0, 0, 30, 0, 0];

  async function hovering(
    graph = () =>
      vault(paths, [
        [0, 1],
        [1, 2],
      ]),
  ) {
    answer = async () => graph();
    const view = await render();
    thread.answer(row);
    await view.settle();
    const { x: cameraX, zoom } = renderer.setCamera.mock.calls.at(-1)![0];
    /** The pixel of node `i`. */
    const at = (i: number) => 100 + (row[i * 3]! - cameraX) * zoom;
    const over = (i: number, ctrlKey = false) => view.pointer("pointermove", at(i), 50, 0, ctrlKey);
    const names = () =>
      [...view.element.querySelectorAll(".name")].map((name) => name.textContent!.trim());
    const entries = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")];
    return { ...view, at, over, names, entries };
  }

  it("emphasizes the node, its neighbors of both directions and the edges to them", async () => {
    const { over, pointer } = await hovering();
    over(1);
    expect(renderer.setEmphasis).toHaveBeenCalledExactlyOnceWith({
      nodes: [1, 0, 2],
      edges: [0, 1],
    });

    pointer("pointermove", 100, 5);
    expect(renderer.setEmphasis).toHaveBeenLastCalledWith(null);
  });

  it("restores everything when the pointer leaves the canvas", async () => {
    const { over, canvas } = await hovering();
    over(3);
    expect(renderer.setEmphasis).toHaveBeenLastCalledWith({ nodes: [3], edges: [] });
    canvas.dispatchEvent(new MouseEvent("pointerleave"));
    expect(renderer.setEmphasis).toHaveBeenLastCalledWith(null);
    expect(preview.leave).toHaveBeenCalledOnce();
  });

  it("asks for the preview of the hovered note below its root", async () => {
    // Two folders of a workspace with a note at the same path.
    const { over } = await hovering(() => ({
      roots: [
        { path: "/v", name: "v" },
        { path: "/w", name: "w" },
      ],
      nodes: [note("a.md"), { ...note("a.md"), root: 1 }, note("b.md"), note("c.md")],
      edges: [],
    }));
    over(1);
    expect(preview.hover).toHaveBeenCalledExactlyOnceWith("a.md", expect.anything(), false, "/w");
    over(0, true);
    expect(preview.hover).toHaveBeenLastCalledWith("a.md", expect.anything(), true, "/v");
  });

  it("asks once per node, and again when ⌘/Ctrl is pressed on it", async () => {
    const { over } = await hovering();
    over(1);
    over(1);
    expect(preview.hover).toHaveBeenCalledOnce();
    over(1, true);
    over(1, true);
    expect(preview.hover).toHaveBeenCalledTimes(2);
  });

  it("has no node for an attachment or an unresolved link by default", async () => {
    answer = async () => ({
      roots: [{ path: "/v", name: "v" }],
      nodes: [
        note("a.md"),
        { ...note("p.png"), kind: "attachment" as const },
        { ...note("missing"), kind: "unresolved" as const, path: null },
      ],
      edges: [
        [0, 1],
        [0, 2],
      ],
    });
    await render();
    expect(renderer.setGraph.mock.calls.at(-1)![0]).toHaveLength(1);
  });

  it("closes the preview when the tab closes", async () => {
    const { over, fixture } = await hovering();
    over(1);
    fixture.destroy();
    expect(preview.close).toHaveBeenCalled();
  });

  it("names the hovered node and its neighbors as plain text", async () => {
    const { names, settle, element, canvas, pointer } = await hovering(() => {
      const graph = vault(paths, [
        [0, 1],
        [1, 2],
      ]);
      const nodes = graph.nodes.map((n, i) => (i === 1 ? { ...n, title: "<b>hub</b>" } : n));
      return { ...graph, nodes };
    });
    // Far out, so only hovering names notes. The wheel hovers what is under the pointer, so leave.
    canvas.dispatchEvent(
      new WheelEvent("wheel", { deltaY: 2000, clientX: 100, clientY: 50, cancelable: true }),
    );
    canvas.dispatchEvent(new MouseEvent("pointerleave"));
    await settle();
    expect(names()).toEqual([]);

    const camera = renderer.setCamera.mock.calls.at(-1)![0];
    pointer("pointermove", 100 + (-10 - camera.x) * camera.zoom, 50);
    await settle();
    expect(names()).toEqual(["<b>hub</b>", "a.md", "b.md"]);
    expect(element.querySelector(".name b")).toBeNull();
  });

  it("names the hubs even zoomed out, not the notes with few links (#1350)", async () => {
    const many = ["hub.md", "a.md", "b.md", "c.md", "d.md"];
    answer = async () =>
      vault(
        many,
        many.slice(1).map((_, i) => [0, i + 1]),
      );
    const { canvas, settle, element } = await render();
    thread.answer(many.flatMap((_, i) => [i * 10, 0, 0]));
    await settle();
    canvas.dispatchEvent(
      new WheelEvent("wheel", { deltaY: 2000, clientX: 100, clientY: 50, cancelable: true }),
    );
    canvas.dispatchEvent(new MouseEvent("pointerleave"));
    await settle();
    const shown = [...element.querySelectorAll(".name")].map((n) => n.textContent!.trim());
    expect(shown).toEqual(["hub.md"]);
  });

  it("puts a backing behind each name, so it reads over edges (#1350)", () => {
    const css = readFileSync("src/app/features/graph/graph.component.css", "utf8");
    const rule = /\.name \{[^}]*\}/.exec(css)![0];
    expect(rule).toContain("background: color-mix(in srgb, var(--nixe-graph-background)");
  });

  it("puts a glow around the hovered node and takes it away on leaving (#1351)", async () => {
    const { element, settle, canvas, over } = await hovering();
    over(1);
    await settle();
    expect(element.querySelector(".glow")).not.toBeNull();
    canvas.dispatchEvent(new MouseEvent("pointerleave"));
    await settle();
    expect(element.querySelector(".glow")).toBeNull();
  });

  it("cuts no name off, as no tooltip can reach it", () => {
    const css = readFileSync("src/app/features/graph/graph.component.css", "utf8");
    const rule = /\.name \{[^}]*\}/.exec(css)![0];
    expect(rule).toContain("white-space: nowrap");
    expect(rule).not.toMatch(/text-overflow|overflow:|max-width/);
  });

  it("names at most 30 notes around a hovered node", async () => {
    const many = Array.from({ length: 50 }, (_, i) => `${i}.md`);
    answer = async () =>
      vault(
        many,
        many.slice(1).map((_, i) => [0, i + 1]),
      );
    const { pointer, element, settle } = await render();
    // The hub at the center, the others on top of each other beside it.
    thread.answer(many.flatMap((_, i) => [i === 0 ? 0 : 20, 0, 0]));
    const camera = renderer.setCamera.mock.calls.at(-1)![0];
    pointer("pointermove", 100 - camera.x * camera.zoom, 50);
    await settle();
    expect(element.querySelectorAll(".name")).toHaveLength(30);
  });

  it("names at most 40 notes, the best linked first, only when zoomed in", async () => {
    const many = Array.from({ length: 50 }, (_, i) => `${i}.md`);
    answer = async () => vault(many, [[49, 48]]);
    const { element, settle, canvas } = await render();
    thread.answer(many.flatMap(() => [0, 0, 0]));
    await settle();
    const names = element.querySelectorAll(".name");
    expect(names).toHaveLength(40);
    expect([names[0]!.textContent!.trim(), names[1]!.textContent!.trim()]).toEqual([
      "48.md",
      "49.md",
    ]);

    canvas.dispatchEvent(
      new WheelEvent("wheel", { deltaY: 2000, clientX: 5, clientY: 5, cancelable: true }),
    );
    canvas.dispatchEvent(new MouseEvent("pointerleave"));
    await settle();
    expect(element.querySelectorAll(".name")).toHaveLength(0);
  });

  it("opens a menu on a node only; Open and Open in new tab open its note", async () => {
    const { pointer, at, entries, settle } = await hovering();
    pointer("pointerdown", 100, 5, 2);
    pointer("pointerup", 100, 5, 2);
    await settle();
    expect(entries()).toHaveLength(0);

    const rightClick = async () => {
      pointer("pointerdown", at(2), 50, 2);
      pointer("pointerup", at(2), 50, 2);
      await settle();
    };
    await rightClick();
    expect(entries().map((entry) => entry.textContent!.trim())).toEqual([
      "Open",
      "Open in new tab",
      "Mind map from here",
    ]);
    expect(openInNewTab).not.toHaveBeenCalled();
    entries()[0]!.click();
    await settle();
    expect(openPreview).toHaveBeenCalledExactlyOnceWith("/v/b.md");

    await rightClick();
    entries()[1]!.click();
    expect(openInNewTab).toHaveBeenCalledExactlyOnceWith("/v/b.md");
  });

  it("opens the mind map of a note, also of the second root (#1236)", async () => {
    const { pointer, at, entries, settle } = await hovering(() => ({
      roots: [
        { path: "/v", name: "v" },
        { path: "/w", name: "w" },
      ],
      nodes: paths.map((path, i) => ({ ...note(path), root: i === 2 ? 1 : 0 })),
      edges: [],
    }));
    pointer("pointerdown", at(2), 50, 2);
    pointer("pointerup", at(2), 50, 2);
    await settle();
    entries()[2]!.click();
    expect(openMindMap).toHaveBeenCalledExactlyOnceWith({ note: { root: "/w", path: "b.md" } });
    expect(openInNewTab).not.toHaveBeenCalled();
  });

  it("neither pans nor opens a menu for a drag with the right button in 2D", async () => {
    const { pointer, at, entries, settle } = await hovering();
    renderer.setCamera.mockClear();
    pointer("pointerdown", at(2), 50, 2);
    pointer("pointermove", at(2) + 30, 50, 2);
    pointer("pointerup", at(2), 50, 2);
    await settle();
    expect(renderer.setCamera).not.toHaveBeenCalled();
    expect(entries()).toHaveLength(0);
  });

  it("places names and the preview from the projection of the renderer in 3D", async () => {
    graphDimensions.set(3);
    renderer.pick.mockReturnValue(1);
    renderer.project.mockImplementation((i: number) => ({ x: 10 * i, y: 20, radius: 4 }));
    const { pointer, element, settle } = await render();
    thread.answer([-20, 0, 5, 20, 0, -5]);
    pointer("pointermove", 10, 20);
    await settle();
    const name = [...element.querySelectorAll<HTMLElement>(".name")].at(0)!;
    expect([name.style.left, name.style.top]).toEqual(["10px", "24px"]);
    expect(preview.hover).toHaveBeenCalledWith(
      "d/b.md",
      { left: 10, top: 16, bottom: 44 },
      false,
      "/v",
    );
  });
});

describe("GraphComponent filters and colors (#1230)", () => {
  /** work/a → work/b → c, plus d on its own. */
  const sample = (): VaultGraph => ({
    roots: [{ path: "/v", name: "v" }],
    nodes: [
      { ...note("work/a.md"), tags: ["x"] },
      note("work/b.md"),
      { ...note("c.md"), tags: ["x"] },
      note("d.md"),
    ],
    edges: [
      [0, 1],
      [1, 2],
    ],
  });
  let search: (query: string) => Promise<{ root: number; path: string }[]>;

  beforeEach(() => {
    answer = async () => sample();
    search = async () => [];
    invoke.mockImplementation(async (command: string, args?: { query: string }) => {
      if (command === "vault_graph") return answer();
      if (command === "graph_matches") return search(args!.query);
      return undefined;
    });
  });

  async function filtering() {
    const view = await render();
    const { element, fixture, settle } = view;
    const click = async (selector: string) => {
      element.querySelector<HTMLElement>(selector)!.click();
      await settle();
    };
    await click("button.filters-toggle");
    const choose = async (field: string, value: string | number | string[]) => {
      const select = fixture.debugElement.query(By.css(`${field} :is(hx-select, hx-multi-select)`));
      select.componentInstance.value.set(value);
      await settle();
    };
    const type = async (query: string) => {
      const input = element.querySelector<HTMLInputElement>("input.query")!;
      input.value = query;
      input.dispatchEvent(new Event("input"));
      await settle();
    };
    const debounced = async () => {
      await new Promise((resolve) => setTimeout(resolve, QUERY_DEBOUNCE + 20));
      await settle();
    };
    /** The number of nodes and the edges of what is drawn. */
    const drawn = () => {
      const [radii, edges] = renderer.setGraph.mock.calls.at(-1)!;
      return [radii.length, edges.length];
    };
    const legend = () =>
      [...element.querySelectorAll(".legend li")].map((l) => l.textContent!.trim());
    return { ...view, click, choose, type, debounced, drawn, legend };
  }

  it("narrows by hidden folders, tag and min. links, switches orphans off and resets", async () => {
    const { choose, click, drawn } = await filtering();
    await click("input.orphans");
    expect(drawn()).toEqual([3, 2]);
    await choose(".min-links-filter", 2);
    expect(drawn()).toEqual([1, 0]);
    await click("button.reset");
    expect(drawn()).toEqual([4, 2]);
    await choose(".hidden-filter", ["work"]);
    expect(drawn()).toEqual([2, 0]);
    await choose(".tag-filter", "x");
    expect(drawn()).toEqual([1, 0]);
  });

  it("shows attachments and unresolved links on demand; they have no preview", async () => {
    answer = async () => ({
      roots: [{ path: "/v", name: "v" }],
      nodes: [
        note("a.md"),
        { ...note("p.png"), kind: "attachment" as const },
        { ...note("missing"), kind: "unresolved" as const, path: null },
      ],
      edges: [
        [0, 1],
        [0, 2],
      ],
    });
    const { click, drawn, pointer, settle } = await filtering();
    await click("input.attachments");
    expect(drawn()).toEqual([2, 1]);
    await click("input.unresolved");
    expect(drawn()).toEqual([3, 2]);

    thread.answer([-30, 0, 0, 0, 0, 0, 30, 0, 0]);
    const camera = renderer.setCamera.mock.calls.at(-1)![0];
    const at = (x: number) => 100 + (x - camera.x) * camera.zoom;
    for (const x of [at(0), at(30)]) pointer("pointermove", x, 50);
    expect(preview.hover).not.toHaveBeenCalled();
    pointer("pointerdown", at(30), 50);
    pointer("pointerup", at(30), 50);
    expect(openInNewTab).not.toHaveBeenCalled();
    pointer("pointerdown", at(0), 50);
    pointer("pointerup", at(0), 50);
    expect(openInNewTab).toHaveBeenCalledExactlyOnceWith("/v/p.png");

    // Neither has a mind map: the attachment has the other entries, the unresolved link no menu.
    const entries = async (x: number) => {
      pointer("pointerdown", x, 50, 2);
      pointer("pointerup", x, 50, 2);
      await settle();
      return [...document.querySelectorAll("[role=menuitem]")].map((e) => e.textContent!.trim());
    };
    expect(await entries(at(0))).toEqual(["Open", "Open in new tab"]);
    expect(await entries(at(30))).toEqual([]);
  });

  it("keeps the place of the nodes that stay and of those that return", async () => {
    const { choose, click } = await filtering();
    thread.answer([1, 2, 0, 3, 4, 0, 5, 6, 0, 7, 8, 0]);
    await choose(".folder-filter", "work");
    expect(thread.last.placed!.fixed).toEqual([true, true]);
    expect(Array.from(thread.last.placed!.positions)).toEqual([1, 2, 0, 3, 4, 0]);
    thread.answer([1, 2, 0, 3, 4, 0]);
    await click("button.reset");
    expect(Array.from(thread.last.placed!.positions)).toEqual([1, 2, 0, 3, 4, 0, 5, 6, 0, 7, 8, 0]);
  });

  it("holds the nodes that were at rest when a filter changes while the layout runs", async () => {
    answer = async () => ({
      roots: [{ path: "/v", name: "v" }],
      nodes: [
        note("a.md"),
        { ...note("p.png"), kind: "attachment" as const },
        { ...note("missing"), kind: "unresolved" as const, path: null },
      ],
      edges: [
        [0, 1],
        [0, 2],
      ],
    });
    const { click } = await filtering();
    thread.answer([1, 2, 0]);
    await click("input.attachments");
    thread.tick([1, 2, 0, 3, 4, 0]);
    await click("input.unresolved");
    expect(thread.last.placed!.fixed).toEqual([true, false, false]);
    // Also without any tick of the run before.
    await click("input.attachments");
    expect(thread.last.placed!.fixed).toEqual([true, false]);
  });

  it("does not hold a hidden node at a place the layout never finished", async () => {
    const { choose, click } = await filtering();
    thread.tick([1, 2, 0, 3, 4, 0, 5, 6, 0, 7, 8, 0]);
    await choose(".folder-filter", "work");
    thread.answer([1, 2, 0, 3, 4, 0]);
    await click("button.reset");
    expect(thread.last.placed!.fixed).toEqual([true, true, false, false]);
    expect(Array.from(thread.last.placed!.positions)).toEqual([1, 2, 0, 3, 4, 0, 5, 6, 0, 7, 8, 0]);
  });

  it.each([
    ["in 3D", ["3D"]],
    ["back in 2D after a layout in 3D", ["3D", "2D"]],
  ] as const)("does not hold a node hidden during a switch, shown %s", async (_, switches) => {
    const { choose, click, element, settle } = await filtering();
    thread.answer([1, 2, 0, 3, 4, 0, 5, 6, 0, 7, 8, 0]);
    await choose(".folder-filter", "work");
    thread.answer([1, 2, 0, 3, 4, 0]);
    for (const label of switches) {
      const buttons = [...element.querySelectorAll<HTMLButtonElement>("hx-select-button button")];
      buttons.find((button) => button.textContent!.trim() === label)!.click();
      await settle();
      thread.answer([1, 2, 3, 4, 5, 6]);
    }
    await click("button.reset");
    expect(thread.last.placed!.fixed).toEqual([true, true, false, false]);
  });

  it("offers Reset where nothing matches", async () => {
    const { type, debounced, click, drawn } = await filtering();
    await type("q");
    await debounced();
    await click("button.reset-filters");
    expect(drawn()).toEqual([4, 2]);
  });

  it("asks a failed search again", async () => {
    search = () => Promise.reject(new Error("broken"));
    const { type, debounced, click, drawn } = await filtering();
    await type("q");
    await debounced();
    search = async () => [{ root: 0, path: "d.md" }];
    await click("button.search-again");
    expect(drawn()).toEqual([1, 0]);
  });

  it("sends the query once typing stops; the newest answer wins", async () => {
    let finishOld!: (matches: { root: number; path: string }[]) => void;
    const { type, debounced, drawn } = await filtering();
    search = () => new Promise((resolve) => (finishOld = resolve));
    await type("o");
    await type("old");
    expect(invoke).not.toHaveBeenCalledWith("graph_matches", expect.anything());
    await debounced();
    expect(invoke).toHaveBeenCalledWith("graph_matches", {
      roots: [{ path: "/v", name: "v" }],
      query: "old",
    });
    expect(invoke.mock.calls.filter(([command]) => command === "graph_matches")).toHaveLength(1);

    search = async () => [{ root: 0, path: "d.md" }];
    await type("new");
    await debounced();
    finishOld([
      { root: 0, path: "c.md" },
      { root: 0, path: "d.md" },
    ]);
    await debounced();
    expect(drawn()).toEqual([1, 0]);
  });

  it.each([
    ["matches nothing", async () => [], "Nothing matches the filters."],
    ["fails", () => Promise.reject(new Error("broken")), "The search failed."],
  ])("shows a message, not the graph, for a query that %s", async (_, result, message) => {
    search = result;
    const { type, debounced, text, canvas } = await filtering();
    await type("q");
    await debounced();
    expect(text()).toContain(message);
    expect(canvas.classList).toContain("invisible");
    expect(thread.open).toBe(0);
  });

  it("starts a single vault colored by folder (#1348)", async () => {
    const { element } = await filtering();
    expect(
      element.querySelector<HTMLInputElement>('.color-by input[value="folder"]')!.checked,
    ).toBe(true);
    expect(renderer.setGroups).not.toHaveBeenLastCalledWith([-1, -1, -1, -1]);
  });

  it("starts a workspace of two folders with two colors and both names", async () => {
    searchRoots.set([
      { path: "/v", name: "Vault" },
      { path: "/w", name: "Wiki" },
    ]);
    answer = async () => ({
      roots: searchRoots()!,
      nodes: [note("a.md"), { ...note("b.md"), root: 1 }],
      edges: [],
    });
    const { legend } = await filtering();
    expect(renderer.setGroups).toHaveBeenLastCalledWith([0, 1]);
    expect(legend()).toEqual(["Vault", "Wiki"]);
  });

  it("says in the legend that a ninth group has the shared color", async () => {
    answer = async () => vault(Array.from({ length: 9 }, (_, i) => `f${i}/n.md`));
    const { click, legend } = await filtering();
    await click('.color-by input[value="folder"]');
    expect(renderer.setGroups).toHaveBeenLastCalledWith([0, 1, 2, 3, 4, 5, 6, 7, -1]);
    expect(legend()).toHaveLength(9);
    expect(legend().at(-1)).toBe("Other (without a color of their own: 1)");
  });

  it("keeps the filters after the tab is closed, also for a new tab (#1476)", async () => {
    const first = await filtering();
    await first.choose(".folder-filter", "work");
    first.fixture.destroy();
    await render();
    expect(renderer.setGraph.mock.calls.at(-1)![0]).toHaveLength(2);
    expect(TestBed.inject(GraphService).choiceOf({})().filter.folder).toBe("work");
  });
});

describe("GraphComponent local graph (#1231)", () => {
  // a → b → c, d → a; e has no link.
  const paths = ["a.md", "b.md", "c.md", "d.md", "e.md"];
  const links: [number, number][] = [
    [0, 1],
    [1, 2],
    [3, 0],
  ];

  beforeEach(() => {
    answer = async () => vault(paths, links);
    activeTab.set(noteTab("/v/a.md"));
  });

  /** The number of nodes of the graph that was drawn last. */
  const drawn = () => renderer.setGraph.mock.calls.at(-1)![0].length;

  async function local() {
    const view = await render();
    const activate = async (path: string | null, kind: string | null = null) => {
      activeTab.set(noteTab(path, kind));
      await view.settle();
    };
    const toggle = async () => {
      view.element.querySelector<HTMLInputElement>(".local-graph")!.click();
      await view.settle();
    };
    await toggle();
    const depth = async (value: number) => {
      const select = view.fixture.debugElement.query(By.css(".depth")).injector.get(HxSelect);
      select.value.set(value);
      await view.settle();
    };
    return { ...view, activate, toggle, depth };
  }

  it("shows the note with its neighbors to the chosen depth, and everything when off", async () => {
    const { depth, toggle } = await local();
    expect(drawn()).toBe(3);
    await depth(2);
    expect(drawn()).toBe(4);
    await toggle();
    expect(drawn()).toBe(5);
  });

  it("follows the note of the other pane, not the Graph tab or a file outside", async () => {
    const { activate } = await local();
    await activate("/v/c.md");
    expect(drawn()).toBe(2);
    const calls = renderer.setGraph.mock.calls.length;
    await activate(null, "graph");
    await activate("/elsewhere/a.md");
    await activate(null);
    expect(renderer.setGraph).toHaveBeenCalledTimes(calls);
  });

  it("marks the open note once the layout placed it, in the local and the whole graph (#1348)", async () => {
    const { element, settle, toggle } = await local();
    thread.answer([0, 0, 0, 10, 0, 0, 20, 0, 0]);
    await settle();
    expect(element.querySelector(".current")).not.toBeNull();
    await toggle();
    thread.answer([0, 0, 0, 10, 0, 0, 20, 0, 0, 30, 0, 0]);
    await settle();
    expect(element.querySelector(".current")).not.toBeNull();
  });

  it("asks to open a note when there is none", async () => {
    activeTab.set(noteTab(null));
    const { text, activate } = await local();
    expect(text()).toContain("Open a note to see its local graph.");
    await activate("/v/e.md");
    expect(drawn()).toBe(1);
    expect(text()).not.toContain("Open a note");
  });

  it("follows a rename and says so when the note is gone", async () => {
    const { settle, text } = await local();
    answer = async () => vault(["z.md", "b.md", "c.md", "d.md", "e.md"], links);
    TestBed.inject(LocalNoteService).renamed("/v/a.md", "/v/z.md");
    revision.update((n) => n + 1);
    await settle();
    expect(drawn()).toBe(3);
    answer = async () => vault(["b.md"]);
    revision.update((n) => n + 1);
    await settle();
    expect(text()).toContain("Open a note to see its local graph.");
  });

  it("keeps the note when the filters hide it, and saves Reset with the mode", async () => {
    const { settle, element } = await local();
    const service = TestBed.inject(GraphService);
    const choice = service.choiceOf(tab);
    choice.update((c) => ({ ...c, panel: true, filter: { ...c.filter, folder: "x" } }));
    await settle();
    expect(drawn()).toBe(1);
    element.querySelector<HTMLButtonElement>(".reset")!.click();
    await settle();
    expect(service.choiceOf({})()).toMatchObject({ local: true, filter: { folder: "" } });
    expect(drawn()).toBe(3);
  });

  it("switches an open tab to local mode for the command", async () => {
    const view = await render();
    TestBed.inject(GraphService).showLocal(tab);
    await view.settle();
    expect(view.element.querySelector<HTMLInputElement>(".local-graph")!.checked).toBe(true);
    expect(drawn()).toBe(3);
  });

  it("leaves the places of the whole graph alone", async () => {
    const { settle, toggle } = await local();
    await toggle();
    thread.answer(paths.flatMap((_, i) => [i * 10, 0, 0]));
    await settle();
    await toggle();
    thread.answer([100, 100, 0, 110, 100, 0, 120, 100, 0]);
    await settle();
    await toggle();
    expect(Array.from(thread.last.placed!.positions.slice(0, 3))).toEqual([0, 0, 0]);
  });
});
