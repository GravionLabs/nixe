import { InjectionToken } from "@angular/core";

import type { GraphCamera, Size } from "./graph-camera";
import type { Emphasis } from "./graph-core";
import type { GraphDimensions, GraphEdge } from "./graph-layout-core";
import type { NoteNode } from "./graph-model";

/** CSS colors as the browser computed them. */
export interface GraphColors {
  readonly background: string;
  readonly node: string;
  readonly edge: string;
  /** The links of the hovered note (#1349). */
  readonly accent: string;
  /** The colors of the groups, in their order. */
  readonly groups: readonly string[];
}

/** Where the 3D camera is and what it looks at, in layout units. */
export interface GraphView {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
}

/** Where a node is drawn: pixels from the top left of the canvas. */
export interface ScreenNode {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

/** Draws one graph into a canvas. Nothing shows before `resize`. */
export interface GraphRenderer {
  /**
   * A new graph: one node per radius (layout units), one line per edge. `kinds` gives an attachment
   * the shape of a diamond, an unresolved link a hollow node (#1351) and a group a double outline in
   * 2D (#1477).
   */
  setGraph(
    radii: Float32Array,
    edges: readonly GraphEdge[],
    kinds?: readonly NoteNode["kind"][],
  ): void;
  /** x, y, z per node of the graph. */
  setPositions(positions: Float32Array): void;
  /**
   * 2D: the camera of `setCamera`, flat. 3D: a perspective camera that the pointer on the canvas
   * orbits (drag), pans (right button) and zooms (wheel); with `animate` it glides on after a drag.
   */
  setDimensions(dimensions: GraphDimensions, animate: boolean): void;
  /** The 2D camera. */
  setCamera(camera: GraphCamera): void;
  /** 3D: shows every node, seen from the direction the camera has. */
  fitView(): void;
  /** The 3D camera; null in 2D. */
  view(): GraphView | null;
  /** Puts the 3D camera back where `view` was. */
  setView(view: GraphView): void;
  /** 3D: the node under the pixel `x`, `y` that is nearest to the camera, or null. */
  pick(x: number, y: number): number | null;
  /** 3D: where `node` is drawn; null behind the camera. */
  project(node: number): ScreenNode | null;
  /** 3D: the pixels per layout unit at the point the camera looks at. */
  scale(): number;
  /** Calls `listener` whenever the pointer moved the 3D camera. */
  onViewChange(listener: () => void): void;
  /** Fades every node and edge that is not in `emphasis`; null shows all alike. */
  setEmphasis(emphasis: Emphasis | null): void;
  setColors(colors: GraphColors): void;
  /**
   * Per node the index of its color in `GraphColors.groups`, or -1 for the node color. `setGraph`
   * gives every node the node color again.
   */
  setGroups(groups: readonly number[]): void;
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
