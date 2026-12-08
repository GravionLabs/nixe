import { InjectionToken } from "@angular/core";

import type { GraphCamera, Size } from "./graph-camera";
import type { GraphEdge } from "./graph-layout-core";

/** CSS colors as the browser computed them. */
export interface GraphColors {
  readonly background: string;
  readonly node: string;
  readonly edge: string;
}

/** Draws one graph into a canvas. Nothing shows before `resize`. */
export interface GraphRenderer {
  /** A new graph: one node per radius (layout units), one line per edge. */
  setGraph(radii: Float32Array, edges: readonly GraphEdge[]): void;
  /** x, y, z per node of the graph. */
  setPositions(positions: Float32Array): void;
  setCamera(camera: GraphCamera): void;
  setColors(colors: GraphColors): void;
  resize(size: Size, pixelRatio: number): void;
  /** Frees the WebGL context; the renderer and its canvas are not used again. */
  dispose(): void;
}

/** The WebView offers no WebGL 2. */
export class WebGlUnavailableError extends Error {}

export type GraphRendererFactory = (canvas: HTMLCanvasElement) => Promise<GraphRenderer>;

/** three.js is large, so it is only loaded once a Graph tab opens. */
const createRenderer: GraphRendererFactory = async (canvas) => {
  const { createThreeRenderer } = await import("./graph-scene");
  return createThreeRenderer(canvas);
};

export const GRAPH_RENDERER = new InjectionToken<GraphRendererFactory>("graph renderer", {
  providedIn: "root",
  factory: () => createRenderer,
});
