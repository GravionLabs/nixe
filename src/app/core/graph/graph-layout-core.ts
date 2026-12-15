import {
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  forceZ,
  type SimulationNode,
} from "d3-force-3d";

export type GraphDimensions = 2 | 3;

/** An edge between two nodes, each given by its index below the node count. */
export interface GraphEdge {
  readonly source: number;
  readonly target: number;
}

/** Where the nodes of an earlier layout of this graph were. */
export interface GraphPlacement {
  /** x, y, z per node; `NaN` for a node without a place. */
  readonly positions: Float32Array;
  /** Per node: true keeps a placed node where it is; else it only starts there. */
  readonly fixed: readonly boolean[];
}

/** What `GraphLayout` sends to the thread that computes. `run` marks the answers. */
export type LayoutCommand =
  | {
      readonly type: "start";
      readonly run: number;
      readonly nodeCount: number;
      readonly edges: readonly GraphEdge[];
      readonly dimensions: GraphDimensions;
      readonly placed?: GraphPlacement;
      /** Per node the group it belongs to, -1 for none; the notes of a group gather. */
      readonly groups?: readonly number[];
    }
  | { readonly type: "dimensions"; readonly run: number; readonly dimensions: GraphDimensions };

export type LayoutMessage =
  | { readonly type: "tick"; readonly run: number; readonly positions: Float32Array<ArrayBuffer> }
  | { readonly type: "rest"; readonly run: number };

const TICKS_PER_BATCH = 5;
const SEED = 0x6e697865;
/** Half the edge of the square or cube of the start positions, per root of the node count. */
const SPREAD = 20;
/** The length a link pulls toward, in layout units; d3's 30 packed the dots and their names together. */
export const LINK_DISTANCE = 70;
/** The push between every two nodes (negative repels); d3's -30 left the names on top of each other. */
export const CHARGE = -180;
/** The pull of a note to the center of its group; above `ORIGIN_PULL`, so the groups form islands (#1479). */
export const GROUP_PULL = 0.2;
/** The pull of every other note to the origin (d3's default). */
export const ORIGIN_PULL = 0.1;
/** The radius of the circle or sphere of the group centers, per root of the node count. */
const GROUP_RADIUS = 15;

type Center = readonly [number, number, number];

/** One center per group: on a circle (2D) or a Fibonacci sphere (3D) around the origin. */
function groupCenters(
  groups: readonly number[],
  dimensions: GraphDimensions,
  radius: number,
): Map<number, Center> {
  const ids = [...new Set(groups.filter((group) => group >= 0))].sort((a, b) => a - b);
  const centers = new Map<number, Center>();
  ids.forEach((id, i) => {
    if (ids.length === 1) {
      centers.set(id, [0, 0, 0]);
    } else if (dimensions === 2) {
      const angle = (2 * Math.PI * i) / ids.length;
      centers.set(id, [radius * Math.cos(angle), radius * Math.sin(angle), 0]);
    } else {
      const z = 1 - (2 * (i + 0.5)) / ids.length;
      const ring = Math.sqrt(1 - z * z);
      const angle = i * Math.PI * (3 - Math.sqrt(5));
      centers.set(id, [
        radius * ring * Math.cos(angle),
        radius * ring * Math.sin(angle),
        radius * z,
      ]);
    }
  });
  return centers;
}

/** mulberry32: small, fast and the same on every machine. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The force simulation of one graph, advanced by the caller. */
export function createSimulation(
  nodeCount: number,
  edges: readonly GraphEdge[],
  dimensions: GraphDimensions,
  placed?: GraphPlacement,
  groups?: readonly number[],
) {
  const random = seededRandom(SEED);
  const spread = SPREAD * Math.sqrt(nodeCount);
  const coordinate = () => (random() * 2 - 1) * spread;
  const nodes: SimulationNode[] = Array.from({ length: nodeCount }, () => ({
    x: coordinate(),
    y: coordinate(),
    z: dimensions === 3 ? coordinate() : 0,
    vx: 0,
    vy: 0,
    vz: 0,
  }));
  let held = 0;
  nodes.forEach((node, i) => {
    const x = placed?.positions[i * 3] ?? NaN;
    const y = placed?.positions[i * 3 + 1] ?? NaN;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    node.x = x;
    node.y = y;
    if (dimensions === 3) node.z = placed?.positions[i * 3 + 2] || node.z;
    if (!placed?.fixed[i]) return;
    node.fx = node.x;
    node.fy = node.y;
    if (dimensions === 3) node.fz = node.z;
    held++;
  });
  // With every node held in place there is nothing to compute.
  let allHeld = held === nodeCount;
  const isNode = (index: number) => Number.isInteger(index) && index >= 0 && index < nodeCount;
  // The link force writes into its links, so it gets copies. A self-link has no direction.
  const links = edges
    .filter((e) => e.source !== e.target && isNode(e.source) && isNode(e.target))
    .map((e) => ({ source: e.source, target: e.target }));

  // The centers of the groups, when the notes are grouped; else every note is pulled to the origin.
  const centers = groups
    ? groupCenters(groups, dimensions, GROUP_RADIUS * Math.sqrt(nodeCount))
    : new Map<number, Center>();
  const centerOf = (i: number) => centers.get(groups?.[i] ?? -1);
  const pull = (axis: 0 | 1 | 2) => {
    const target = (_: unknown, i: number) => centerOf(i)?.[axis] ?? 0;
    const strength = (_: unknown, i: number) => (centerOf(i) ? GROUP_PULL : ORIGIN_PULL);
    return [target, strength] as const;
  };
  const axisForce = (axis: 0 | 1 | 2) => {
    const [target, strength] = pull(axis);
    const make = axis === 0 ? forceX : axis === 1 ? forceY : forceZ;
    return make(target).strength(strength);
  };

  // The constructor starts a timer of its own; the ticks here are driven by the caller.
  const simulation = forceSimulation(nodes, dimensions)
    .stop()
    .force("link", forceLink(links).distance(LINK_DISTANCE))
    .force("charge", forceManyBody().strength(CHARGE))
    // A weak pull to the origin keeps unlinked parts from drifting away; a group pulls to its center.
    .force("x", axisForce(0))
    .force("y", axisForce(1))
    .force("z", dimensions === 3 ? axisForce(2) : null);

  const atRest = () => allHeld || simulation.alpha() < simulation.alphaMin();

  return {
    atRest,
    tick(count: number): void {
      for (let i = 0; i < count && !atRest(); i++) simulation.tick();
    },
    /** x, y, z per node; a new array on every call, so it can be transferred. */
    positions(): Float32Array<ArrayBuffer> {
      const positions = new Float32Array(nodeCount * 3);
      nodes.forEach((node, i) => positions.set([node.x, node.y, node.z], i * 3));
      return positions;
    },
    /** Keeps x and y and lays out again from there. */
    setDimensions(next: GraphDimensions): void {
      allHeld = nodeCount === 0;
      for (const node of nodes) {
        delete node.fx;
        delete node.fy;
        delete node.fz;
        // A flat graph has no force along z, so 3D needs a start away from the plane.
        node.z = next === 3 ? node.z || coordinate() : 0;
        node.vz = 0;
      }
      simulation
        .numDimensions(next)
        .force("z", next === 3 ? axisForce(2) : null)
        .alpha(1);
    },
  };
}

/**
 * Answers the commands with batches of positions until the layout is at rest. It yields between the
 * batches, so the next command is read while a layout runs. Used by the worker and, without one, by
 * the same thread.
 */
export function createLayoutHost(post: (message: LayoutMessage) => void) {
  let simulation: ReturnType<typeof createSimulation> | undefined;
  let run = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const step = () => {
    const current = run;
    if (!simulation) return;
    simulation.tick(TICKS_PER_BATCH);
    post({ type: "tick", run: current, positions: simulation.positions() });
    // The receiver of the same thread can have sent a command from within `post`.
    if (current !== run) return;
    if (simulation.atRest()) post({ type: "rest", run: current });
    else timer = setTimeout(step);
  };

  return {
    handle(command: LayoutCommand): void {
      clearTimeout(timer);
      run = command.run;
      if (command.type === "start") {
        const { nodeCount, edges, dimensions, placed, groups } = command;
        simulation = createSimulation(nodeCount, edges, dimensions, placed, groups);
      } else {
        simulation?.setDimensions(command.dimensions);
      }
      timer = setTimeout(step);
    },
    dispose(): void {
      clearTimeout(timer);
      simulation = undefined;
      run = -1;
    },
  };
}
