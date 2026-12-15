import {
  createLayoutHost,
  type GraphDimensions,
  type GraphEdge,
  type GraphPlacement,
  type LayoutCommand,
  type LayoutMessage,
} from "./graph-layout-core";

export type { GraphDimensions, GraphEdge, GraphPlacement } from "./graph-layout-core";

/** `tick`: `positions` changed. `rest`: they stay as they are. */
export type GraphLayoutEvent = "tick" | "rest";

/** The thread that computes a layout. */
export interface LayoutPort {
  send(command: LayoutCommand): void;
  close(): void;
}

export type LayoutPortFactory = (receive: (message: LayoutMessage) => void) => LayoutPort;

const createPort: LayoutPortFactory = (receive) => {
  if (typeof Worker === "undefined") {
    const host = createLayoutHost(receive);
    return { send: (command) => host.handle(command), close: () => host.dispose() };
  }
  // A file of the app: the CSP (`script-src 'self'`) blocks a `blob:` worker.
  const worker = new Worker(new URL("./graph-layout.worker", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<LayoutMessage>) => receive(data);
  return { send: (command) => worker.postMessage(command), close: () => worker.terminate() };
};

/** The force layout of a graph in 2 or 3 dimensions, computed without blocking the window. */
export class GraphLayout {
  private port: LayoutPort | undefined;
  private run = 0;
  private current = new Float32Array(0);
  private graph:
    | { nodeCount: number; edges: readonly GraphEdge[]; dimensions: GraphDimensions }
    | undefined;
  private started: readonly number[] = [];
  private readonly listeners = new Set<(event: GraphLayoutEvent) => void>();

  /** Per node the group it belongs to, -1 for none; the next `start` gathers the notes of a group (#1479). */
  groups: readonly number[] = [];

  constructor(private readonly open: LayoutPortFactory = createPort) {}

  /** x, y, z per node, z is 0 in 2D. All 0 until the first `tick` of a `start`. */
  get positions(): Float32Array {
    return this.current;
  }

  /** Returns the function that removes the listener. */
  subscribe(listener: (event: GraphLayoutEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Lays out a new graph; a running one is dropped. Edges name nodes by index. */
  start(
    nodeCount: number,
    edges: readonly GraphEdge[],
    dimensions: GraphDimensions,
    placed?: GraphPlacement,
  ): void {
    this.stop();
    this.graph = { nodeCount, edges, dimensions };
    this.started = this.groups;
    this.current = new Float32Array(nodeCount * 3);
    this.port = this.open((message) => this.receive(message));
    this.port.send({
      type: "start",
      run: this.run,
      nodeCount,
      edges,
      dimensions,
      placed,
      groups: this.groups,
    });
  }

  /**
   * Lays the started graph out again from `positions` with no node held, when `groups` changed since
   * it started. Returns whether it did.
   */
  regroup(positions: Float32Array): boolean {
    const { graph, groups, started } = this;
    const same =
      groups.length === started.length && groups.every((group, i) => group === started[i]);
    if (!graph || !this.port || same) return false;
    const fixed = Array.from({ length: graph.nodeCount }, () => false);
    this.start(graph.nodeCount, graph.edges, graph.dimensions, {
      positions: Float32Array.from(positions),
      fixed,
    });
    return true;
  }

  /** Lays the started graph out again from where it is. Without effect after `stop`. */
  setDimensions(dimensions: GraphDimensions): void {
    this.port?.send({ type: "dimensions", run: ++this.run, dimensions });
  }

  /** Ends the computation and the events. `positions` keep their last value. */
  stop(): void {
    this.run++;
    this.port?.close();
    this.port = undefined;
  }

  private receive(message: LayoutMessage): void {
    // An answer to an earlier command can still be on its way.
    if (message.run !== this.run) return;
    if (message.type === "tick") this.current = message.positions;
    for (const listener of this.listeners) listener(message.type);
  }
}
