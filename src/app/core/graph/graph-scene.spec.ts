// @vitest-environment jsdom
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
import { createThreeRenderer } from "./graph-scene";

const canvas = (context: unknown) => {
  const element = document.createElement("canvas");
  element.getContext = (() => context) as unknown as HTMLCanvasElement["getContext"];
  return element;
};

afterEach(() => vi.restoreAllMocks());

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
    expect(nodes.count).toBe(3);
    expect(Array.from(lines.geometry.getAttribute("position").array)).toEqual([
      0, 0, 0, 1, 2, 0, 1, 2, 0, 3, 4, 0,
    ]);

    renderer.dispose();
    expect(gl.dispose).toHaveBeenCalledOnce();
    expect(gl.forceContextLoss).toHaveBeenCalledOnce();
  });
});
