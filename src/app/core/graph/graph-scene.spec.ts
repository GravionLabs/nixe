// @vitest-environment jsdom
import { Color } from "three";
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
import { createThreeRenderer, MANY_NODES } from "./graph-scene";

const canvas = (context: unknown) => {
  const element = document.createElement("canvas");
  element.getContext = (() => context) as unknown as HTMLCanvasElement["getContext"];
  return element;
};

afterEach(() => vi.restoreAllMocks());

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
    const [lines, nodes] = scene.children;
    expect(scene.children).toHaveLength(2);
    // Three copies of the circle in one geometry.
    expect(nodes.geometry.getAttribute("position").count).toBe(3 * 22);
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
    renderer.setColors({ background: "", node: "", edge: "", groups: [] });
    gl.render.mockClear();
    renderer.resize({ width: 100, height: 100 }, 1);
    await vi.waitFor(() => expect(gl.render).toHaveBeenCalled());
    const [lines, nodes] = gl.render.mock.lastCall![0].children;
    const nodeTints = () => tintsOf(nodes, 3);
    const edgeTints = () => Array.from(lines.geometry.getAttribute("color").array as Float32Array);
    const [allNodes, allEdges] = [nodeTints(), edgeTints()];

    lines.parent.background.setRGB(1, 0, 0);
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
    renderer.setColors({ background: "", node: "", edge: "", groups: [""] });
    gl.render.mockClear();
    renderer.resize({ width: 100, height: 100 }, 1);
    await vi.waitFor(() => expect(gl.render).toHaveBeenCalled());
    const nodes = gl.render.mock.lastCall![0].children[1];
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
    renderer.setColors({ background: "", node: "", edge: "", groups: [] });
    gl.render.mockClear();
    renderer.resize({ width: 100, height: 100 }, 1);
    await vi.waitFor(() => expect(gl.render).toHaveBeenCalled());
    const nodes = gl.render.mock.lastCall![0].children[1];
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

describe("a large graph (#1232)", () => {
  it("draws each node with fewer triangles, in 2D and 3D, and keeps its color", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const renderer = createThreeRenderer(canvas({}));
    gl.render.mockClear();
    const triangles = () => {
      const nodes = gl.render.mock.lastCall![0].children[1];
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
    expect(await drawn(MANY_NODES, 2)).toBe(20);
    expect(await drawn(MANY_NODES + 1, 2)).toBe(8);
    expect(await drawn(MANY_NODES, 3)).toBe(360);
    expect(await drawn(MANY_NODES + 1, 3)).toBe(20);

    renderer.setGroups([0]);
    const nodes = gl.render.mock.lastCall![0].children[1];
    const own = tintsOf(nodes, 1);
    renderer.setDimensions(2, false);
    expect(tintsOf(nodes, 1)).toEqual(own);
    renderer.dispose();
  });
});
