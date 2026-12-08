// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import type { IndexStatus, VaultGraph } from "../../core/file/backend";
import { GraphLayout, type LayoutPortFactory } from "../../core/graph/graph-layout";
import type { LayoutCommand, LayoutMessage } from "../../core/graph/graph-layout-core";
import {
  GRAPH_RENDERER,
  WebGlUnavailableError,
  type GraphRenderer,
} from "../../core/graph/graph-renderer";
import { IndexService } from "../../core/index/index.service";
import { SettingsService } from "../../core/settings/settings.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { WorkspacesService } from "../../core/workspace/workspaces.service";
import { GRAPH_LAYOUT, GraphComponent } from "./graph.component";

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
  setColors: vi.fn(),
  resize: vi.fn(),
  dispose: vi.fn(),
} satisfies GraphRenderer;

const status = signal<IndexStatus>({ state: "ready", done: 0, total: 0, notes: 0, error: null });
const revision = signal(0);
const graphDimensions = signal<2 | 3>(2);
const openInNewTab = vi.fn();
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
  renderer.view.mockReturnValue(null);
  renderer.pick.mockReturnValue(null);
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
      { provide: SettingsService, useValue: { graphDimensions } },
      { provide: TabsService, useValue: { openInNewTab, notice } },
      { provide: WorkspaceService, useValue: { vaultRoot: () => "/v" } },
      {
        provide: WorkspacesService,
        useValue: { searchRoots: () => null, indexRevision: signal(0), rootName: () => "v" },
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
  const pointer = (type: string, x: number, y: number, button = 0) => {
    const event = new MouseEvent(type, { clientX: x, clientY: y, button });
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
    expect(thread.last.placed!.fixed).toBe(true);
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
    expect(renderer.pick).toHaveBeenCalledExactlyOnceWith(60, 40);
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
