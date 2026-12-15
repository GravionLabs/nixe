// @vitest-environment jsdom
import { Color, MeshBasicMaterial, MeshLambertMaterial } from "three";
import type * as Three from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

const gl = vi.hoisted(() => ({
  created: vi.fn(),
  render: vi.fn(),
  dispose: vi.fn(),
  forceContextLoss: vi.fn(),
}));
vi.mock("three", async (original) => ({
  ...(await original<typeof Three>()),
  WebGLRenderer: class {
    constructor() {
      gl.created();
    }
    setPixelRatio = vi.fn();
    setSize = vi.fn();
    render = gl.render;
    dispose = gl.dispose;
    forceContextLoss = gl.forceContextLoss;
  },
}));

import { WebGlUnavailableError } from "./graph-renderer";
import { createThreeRenderer, FADE_MS, GROW_MS, MANY_EDGES, MANY_NODES } from "./graph-scene";

const canvas = (context: unknown) => {
  const element = document.createElement("canvas");
  element.getContext = (() => context) as unknown as HTMLCanvasElement["getContext"];
  return element;
};

afterEach(() => vi.restoreAllMocks());

/** The node mesh of a drawn scene: the one child that colors node by node. */
const nodesOf = (scene: { children: object[] }) =>
  scene.children.find((child) => "getColorAt" in child) as unknown as {
    getColorAt(node: number, into: Three.Color): Three.Color;
    geometry: Three.BufferGeometry;
  };

/** r, g, b of each of the first `count` nodes. */
const tintsOf = (
  nodes: { getColorAt(node: number, into: Three.Color): Three.Color },
  count: number,
) => Array.from({ length: count }, (_, i) => nodes.getColorAt(i, new Color()).toArray()).flat();

describe("createThreeRenderer", () => {
  it("rejects a WebView without WebGL before three.js complains", () => {
    const error = vi.spyOn(console, "error");
    expect(() => createThreeRenderer(canvas(null))).toThrow(WebGlUnavailableError);
    expect(gl.created).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("draws one mesh for the nodes and one for the edges, and frees the context", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const renderer = createThreeRenderer(canvas({}));
    renderer.setGraph(Float32Array.from([4, 6, 4]), [
      { source: 0, target: 1 },
      { source: 1, target: 2 },
    ]);
    renderer.setPositions(Float32Array.from([0, 0, 0, 1, 2, 0, 3, 4, 0]));
    renderer.resize({ width: 100, height: 100 }, 1);
    await vi.waitFor(() => expect(gl.render).toHaveBeenCalled());

    const [scene] = gl.render.mock.calls[0]!;
    const [lines, nodes] = [scene.children[0], nodesOf(scene)];
    // The 1 px lines, the wide lines, the accent lines of the emphasis, the light of 3D (ambient and
    // the camera that carries the other one) and the nodes.
    expect(scene.children).toHaveLength(6);
    // Three copies of the ring and its fill (two circles of 22 corners) and the gap of a group (a band
    // of 42) in one geometry (#1351, #1477).
    expect(nodes.geometry.getAttribute("position").count).toBe(3 * (2 * 22 + 42));
    expect(Array.from(lines.geometry.getAttribute("position").array)).toEqual([
      0, 0, 0, 1, 2, 0, 1, 2, 0, 3, 4, 0,
    ]);

    renderer.dispose();
    expect(gl.dispose).toHaveBeenCalledOnce();
    expect(gl.forceContextLoss).toHaveBeenCalledOnce();
  });
});

describe("the 3D camera (#1228)", () => {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 50));

  function scene() {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const element = canvas({});
    const renderer = createThreeRenderer(element);
    // Node 1 is in front of node 0, both on the axis; node 2 is far to the right.
    renderer.setGraph(Float32Array.from([8, 8, 8]), []);
    renderer.setPositions(Float32Array.from([0, 0, -40, 0, 0, 40, 200, 0, 0]));
    renderer.resize({ width: 400, height: 400 }, 1);
    return { renderer, element };
  }

  it("is a perspective camera in 3D and the flat one in 2D", async () => {
    const { renderer } = scene();
    gl.render.mockClear();
    renderer.setDimensions(3, false);
    await vi.waitFor(() => expect(gl.render).toHaveBeenCalled());
    const [drawn, camera] = gl.render.mock.lastCall!;
    expect(camera.isPerspectiveCamera).toBe(true);
    const lines = drawn.children[0];
    expect(lines.geometry.getAttribute("position")).toBeDefined();

    gl.render.mockClear();
    renderer.setDimensions(2, false);
    await vi.waitFor(() => expect(gl.render).toHaveBeenCalled());
    expect(gl.render.mock.lastCall![1].isOrthographicCamera).toBe(true);
    expect(renderer.view()).toBeNull();
    renderer.dispose();
  });

  it("picks the node under the pointer that is nearest to the camera", () => {
    const { renderer } = scene();
    renderer.setDimensions(3, false);
    renderer.setView({ position: [0, 0, 500], target: [0, 0, 0] });
    expect(renderer.pick(200, 200)).toBe(1);
    expect(renderer.pick(200, 100)).toBeNull();
    // From behind, the other one is in front.
    renderer.setView({ position: [0, 0, -500], target: [0, 0, 0] });
    expect(renderer.pick(200, 200)).toBe(0);
    renderer.dispose();
  });

  it("fits every node into the picture", () => {
    const { renderer } = scene();
    renderer.setDimensions(3, false);
    renderer.fitView();
    const view = renderer.view()!;
    expect(view.target).toEqual([100, 0, 0]);
    expect(view.position[2]).toBeGreaterThan(200);
    renderer.dispose();
  });

  it.each([
    [true, true],
    [false, false],
  ])("glides on after a drag only when it may animate (%s)", async (animate, glides) => {
    const { renderer, element } = scene();
    // jsdom has no pointer capture.
    element.setPointerCapture = element.releasePointerCapture = () => undefined;
    Object.defineProperty(element, "clientHeight", { value: 400 });
    document.body.append(element);
    renderer.setDimensions(3, animate);
    const pointer = (type: string, x: number) => {
      const event = new MouseEvent(type, { clientX: x, clientY: 100, button: 0, bubbles: true });
      Object.defineProperties(event, {
        pointerId: { value: 1 },
        pointerType: { value: "mouse" },
        pageX: { value: x },
        pageY: { value: 100 },
      });
      element.dispatchEvent(event);
    };
    pointer("pointerdown", 100);
    pointer("pointermove", 160);
    pointer("pointerup", 160);
    const released = renderer.view()!.position;
    await flush();
    const later = renderer.view()!.position;
    expect(Math.abs(later[0] - released[0]) > 0.001).toBe(glides);
    renderer.dispose();
    element.remove();
  });
});

describe("emphasis and projection (#1229)", () => {
  it("fades all but the emphasized nodes and edges, and restores them", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const renderer = createThreeRenderer(canvas({}));
    renderer.setGraph(Float32Array.from([4, 4, 4]), [
      { source: 0, target: 1 },
      { source: 1, target: 2 },
    ]);
    // Without a 2D context the colors stay as they are; give nodes and edges something to differ.
    renderer.setColors({ background: "", node: "", edge: "", accent: "", groups: [] });
    gl.render.mockClear();
    renderer.resize({ width: 100, height: 100 }, 1);
    await vi.waitFor(() => expect(gl.render).toHaveBeenCalled());
    const scene = gl.render.mock.lastCall![0];
    const [lines, nodes] = [scene.children[0], nodesOf(scene)];
    const nodeTints = () => tintsOf(nodes, 3);
    const edgeTints = () => Array.from(lines.geometry.getAttribute("color").array as Float32Array);
    // The target end of an edge fades toward the background, so it is set before the first look.
    lines.parent.background.setRGB(1, 0, 0);
    renderer.setEmphasis(null);
    const [allNodes, allEdges] = [nodeTints(), edgeTints()];

    renderer.setEmphasis({ nodes: [0, 1], edges: [0] });
    expect(nodeTints().slice(0, 6)).toEqual(allNodes.slice(0, 6));
    expect(nodeTints().slice(6)).not.toEqual(allNodes.slice(6));
    expect(edgeTints().slice(6)).not.toEqual(allEdges.slice(6));

    renderer.setEmphasis(null);
    expect(nodeTints()).toEqual(allNodes);
    expect(edgeTints()).toEqual(allEdges);
    renderer.dispose();
  });

  it("gives a node of a group its color, also after a fade", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const renderer = createThreeRenderer(canvas({}));
    // Linked, so neither is drawn as a note without links.
    renderer.setGraph(Float32Array.from([4, 4]), [{ source: 0, target: 1 }]);
    // Without a 2D context a group color stays white; the node color is set apart below.
    renderer.setColors({ background: "", node: "", edge: "", accent: "", groups: [""] });
    gl.render.mockClear();
    renderer.resize({ width: 100, height: 100 }, 1);
    await vi.waitFor(() => expect(gl.render).toHaveBeenCalled());
    const nodes = nodesOf(gl.render.mock.lastCall![0]);
    const tints = () => tintsOf(nodes, 2);
    const own = (renderer as unknown as { nodeColor: Three.Color }).nodeColor.setRGB(1, 0, 0);

    renderer.setGroups([0, -1]);
    expect(tints()).toEqual([1, 1, 1, own.r, own.g, own.b]);
    renderer.setEmphasis({ nodes: [0], edges: [] });
    expect(tints().slice(0, 3)).toEqual([1, 1, 1]);
    renderer.dispose();
  });

  it("draws a node without links paler than a linked one (#1348)", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const renderer = createThreeRenderer(canvas({}));
    renderer.setGraph(Float32Array.from([4, 4, 3]), [{ source: 0, target: 1 }]);
    renderer.setColors({ background: "", node: "", edge: "", accent: "", groups: [] });
    gl.render.mockClear();
    renderer.resize({ width: 100, height: 100 }, 1);
    await vi.waitFor(() => expect(gl.render).toHaveBeenCalled());
    const nodes = nodesOf(gl.render.mock.lastCall![0]);
    const internals = renderer as unknown as { nodeColor: Three.Color; background: Three.Color };
    internals.nodeColor.setRGB(1, 0, 0);
    internals.background.setRGB(0, 0, 0);
    renderer.setGroups([-1, -1, -1]);
    const [linked, , orphan] = [0, 1, 2].map((i) => nodes.getColorAt(i, new Color()).r);
    expect(linked).toBe(1);
    expect(orphan).toBeCloseTo(0.5);
    renderer.dispose();
  });

  it("says where a node is drawn in 3D and tells when the camera moved", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const renderer = createThreeRenderer(canvas({}));
    renderer.setGraph(Float32Array.from([8]), []);
    renderer.resize({ width: 400, height: 400 }, 1);
    expect(renderer.project(0)).toBeNull();
    const moved = vi.fn();
    renderer.onViewChange(moved);
    renderer.setDimensions(3, false);
    renderer.setView({ position: [0, 0, 400], target: [0, 0, 0] });
    expect(moved).toHaveBeenCalled();
    const at = renderer.project(0)!;
    expect([at.x, at.y]).toEqual([200, 200]);
    expect(at.radius).toBeCloseTo(renderer.scale() * 8);
    renderer.dispose();
  });
});

describe("the edges (#1349)", () => {
  it("are wide lines up to MANY_EDGES, and 1 px lines above", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const renderer = createThreeRenderer(canvas({}));
    const chain = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ source: i, target: i + 1 }));
    const kinds = () => {
      const [thin, wide] = (gl.render.mock.lastCall![0] as Three.Scene).children;
      return [thin!.visible, wide!.visible];
    };
    renderer.resize({ width: 100, height: 100 }, 1);
    gl.render.mockClear();
    renderer.setGraph(new Float32Array(MANY_EDGES + 1).fill(4), chain(MANY_EDGES));
    await vi.waitFor(() => expect(gl.render).toHaveBeenCalled());
    expect(kinds()).toEqual([false, true]);
    gl.render.mockClear();
    renderer.setGraph(new Float32Array(MANY_EDGES + 2).fill(4), chain(MANY_EDGES + 1));
    await vi.waitFor(() => expect(gl.render).toHaveBeenCalled());
    expect(kinds()).toEqual([true, false]);
    renderer.dispose();
  });

  it("run from the color of the source toward the background, and the emphasis is drawn wide on top", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const renderer = createThreeRenderer(canvas({}));
    renderer.setGraph(Float32Array.from([4, 4, 4]), [
      { source: 0, target: 1 },
      { source: 1, target: 2 },
    ]);
    renderer.setPositions(Float32Array.from([0, 0, 0, 10, 0, 0, 20, 0, 0]));
    renderer.setColors({ background: "", node: "", edge: "", accent: "", groups: [""] });
    gl.render.mockClear();
    renderer.resize({ width: 100, height: 100 }, 1);
    await vi.waitFor(() => expect(gl.render).toHaveBeenCalled());
    const scene = gl.render.mock.lastCall![0] as Three.Scene;
    const internals = renderer as unknown as { edgeColor: Three.Color; background: Three.Color };
    internals.edgeColor.setRGB(0, 0, 0);
    internals.background.setRGB(0, 0, 0);
    renderer.setGroups([0, -1, -1]);
    const tints = (scene.children[0] as Three.LineSegments).geometry.getAttribute("color").array;
    // Edge 0 starts at the white group color of node 0, mixed half; its target end is darker.
    expect(tints[0]).toBeCloseTo(0.5);
    expect(tints[3]).toBeLessThan(tints[0]!);
    // Edge 1 starts at a node without a group: the plain edge color.
    expect(tints[6]).toBe(0);

    const strong = scene.children[2]!;
    expect(strong.visible).toBe(false);
    renderer.setEmphasis({ nodes: [0, 1], edges: [0] });
    expect(strong.visible).toBe(true);
    renderer.setEmphasis(null);
    expect(strong.visible).toBe(false);
    renderer.dispose();
  });
});

describe("the nodes (#1351)", () => {
  async function drawnNodes(kinds: ("note" | "attachment" | "unresolved" | "group")[]) {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const renderer = createThreeRenderer(canvas({}));
    const edges = kinds.slice(1).map((_, i) => ({ source: 0, target: i + 1 }));
    renderer.setGraph(new Float32Array(kinds.length).fill(10), edges, kinds);
    renderer.setColors({ background: "", node: "", edge: "", accent: "", groups: [] });
    gl.render.mockClear();
    renderer.resize({ width: 100, height: 100 }, 1);
    await vi.waitFor(() => expect(gl.render).toHaveBeenCalled());
    const nodes = nodesOf(gl.render.mock.lastCall![0]);
    return { renderer, nodes };
  }

  it("draw a ring and a lighter fill", async () => {
    const { renderer, nodes } = await drawnNodes(["note", "note"]);
    const internals = renderer as unknown as { nodeColor: Three.Color; background: Three.Color };
    internals.nodeColor.setRGB(1, 0, 0);
    internals.background.setRGB(1, 1, 1);
    renderer.setGroups([-1, -1]);
    const colors = nodes.geometry.getAttribute("color");
    // The first corner is the center of the ring, the 23rd the center of the fill.
    expect([colors.getX(0), colors.getY(0)]).toEqual([1, 0]);
    expect(colors.getY(22)).toBeGreaterThan(0.5);
    renderer.dispose();
  });

  it("make an attachment a diamond and an unresolved link hollow", async () => {
    const { renderer, nodes } = await drawnNodes(["note", "attachment", "unresolved"]);
    const internals = renderer as unknown as { background: Three.Color };
    internals.background.setRGB(0.2, 0.3, 0.4);
    renderer.setGroups([-1, -1, -1]);
    renderer.setPositions(new Float32Array(9));
    const places = nodes.geometry.getAttribute("position");
    // 22 of the ring, 22 of the fill, 42 of the gap between the outlines of a group.
    const corners = 86;
    // Corner 2 of the circle is at 18°: on the circle it lies 10 from the center, on the diamond less.
    const reach = (node: number) =>
      Math.hypot(places.getX(node * corners + 2), places.getY(node * corners + 2));
    expect(reach(0)).toBeCloseTo(10);
    expect(reach(1)).toBeLessThan(9);
    const colors = nodes.geometry.getAttribute("color");
    expect(colors.getX(2 * corners + 22)).toBeCloseTo(0.2);
    expect(colors.getZ(2 * corners + 22)).toBeCloseTo(0.4);
    renderer.dispose();
  });

  it("give a group two outlines with the background between them (#1477)", async () => {
    const { renderer, nodes } = await drawnNodes(["note", "group"]);
    const internals = renderer as unknown as { nodeColor: Three.Color; background: Three.Color };
    internals.nodeColor.setRGB(1, 0, 0);
    internals.background.setRGB(0, 0, 1);
    renderer.setGroups([-1, -1]);
    const colors = nodes.geometry.getAttribute("color");
    const corners = 86;
    // Corner 44 is the first of the gap: the ring's color on a note, the background on a group.
    expect([colors.getX(44), colors.getZ(44)]).toEqual([1, 0]);
    expect([colors.getX(corners + 44), colors.getZ(corners + 44)]).toEqual([0, 1]);
    // Its outer outline keeps the color.
    expect(colors.getX(corners)).toBe(1);
    renderer.dispose();
  });

  it("are lit spheres in 3D and flat in 2D", async () => {
    const { renderer, nodes } = await drawnNodes(["note"]);
    expect((nodes as unknown as Three.Mesh).material).toBeInstanceOf(MeshBasicMaterial);
    renderer.setDimensions(3, false);
    expect((nodes as unknown as Three.Mesh).material).toBeInstanceOf(MeshLambertMaterial);
    renderer.dispose();
  });
});

describe("motion (#1352)", () => {
  const scaleOf = (nodes: { geometry: Three.BufferGeometry }) =>
    // The first corner of the ring is its center; the second lies on the circle at 0°.
    nodes.geometry.getAttribute("position").getX(1) -
    nodes.geometry.getAttribute("position").getX(0);

  async function scene(animate: boolean) {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const renderer = createThreeRenderer(canvas({}));
    renderer.setDimensions(2, animate);
    renderer.resize({ width: 100, height: 100 }, 1);
    renderer.setCamera({ x: 0, y: 0, zoom: 1 });
    gl.render.mockClear();
    renderer.setGraph(Float32Array.from([10, 10]), [{ source: 0, target: 1 }]);
    await vi.waitFor(() => expect(gl.render).toHaveBeenCalled());
    return { renderer, scene: gl.render.mock.lastCall![0] as Three.Scene };
  }

  it("grows new nodes in, and draws them at once with reduced motion", async () => {
    const still = await scene(false);
    expect(scaleOf(nodesOf(still.scene))).toBe(10);
    still.renderer.dispose();

    const moving = await scene(true);
    const nodes = nodesOf(moving.scene);
    expect(scaleOf(nodes)).toBeLessThan(10);
    await vi.waitFor(() => expect(scaleOf(nodes)).toBeCloseTo(10), { timeout: GROW_MS * 3 });
    moving.renderer.dispose();
  });

  it("fades the emphasis out before it drops it", async () => {
    const { renderer, scene: drawn } = await scene(true);
    const strong = drawn.children[2]!;
    renderer.setEmphasis({ nodes: [0, 1], edges: [0] });
    renderer.setEmphasis(null);
    expect(strong.visible).toBe(true);
    await vi.waitFor(() => expect(strong.visible).toBe(false), { timeout: FADE_MS * 5 });
    renderer.dispose();
  });
});

describe("a large graph (#1232)", () => {
  it("draws each node with fewer triangles, in 2D and 3D, and keeps its color", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const renderer = createThreeRenderer(canvas({}));
    gl.render.mockClear();
    const triangles = () => {
      const nodes = nodesOf(gl.render.mock.lastCall![0]);
      const { count } = nodes.geometry.getIndex()!;
      return count / 3;
    };
    const drawn = async (count: number, dimensions: 2 | 3) => {
      gl.render.mockClear();
      renderer.setDimensions(dimensions, false);
      renderer.setGraph(new Float32Array(count).fill(4), []);
      await vi.waitFor(() => expect(gl.render).toHaveBeenCalled());
      return triangles() / count;
    };
    // A ring and a fill of 20 triangles each and a gap of 40 (#1477); many nodes are plain.
    expect(await drawn(MANY_NODES, 2)).toBe(80);
    expect(await drawn(MANY_NODES + 1, 2)).toBe(8);
    expect(await drawn(MANY_NODES, 3)).toBe(360);
    expect(await drawn(MANY_NODES + 1, 3)).toBe(20);

    renderer.setGroups([0]);
    const nodes = nodesOf(gl.render.mock.lastCall![0]);
    const own = tintsOf(nodes, 1);
    renderer.setDimensions(2, false);
    expect(tintsOf(nodes, 1)).toEqual(own);
    renderer.dispose();
  });
});
