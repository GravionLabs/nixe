import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LINK_DISTANCE, type LayoutCommand, type LayoutMessage } from "./graph-layout-core";
import {
  GraphLayout,
  type GraphDimensions,
  type GraphEdge,
  type GraphLayoutEvent,
} from "./graph-layout";

/** Two rings of `size` nodes each, joined by one edge. */
function twoClusters(size: number): GraphEdge[] {
  const ring = (offset: number) =>
    Array.from({ length: size }, (_, i) => [
      { source: offset + i, target: offset + ((i + 1) % size) },
      { source: offset + i, target: offset + ((i + 2) % size) },
    ]).flat();
  return [...ring(0), ...ring(size), { source: 0, target: size }];
}

function untilRest(layout: GraphLayout): Promise<GraphLayoutEvent[]> {
  return new Promise((resolve) => {
    const events: GraphLayoutEvent[] = [];
    const unsubscribe = layout.subscribe((event) => {
      events.push(event);
      if (event === "rest") {
        unsubscribe();
        resolve(events);
      }
    });
  });
}

async function layOut(
  nodeCount: number,
  edges: GraphEdge[],
  dimensions: GraphDimensions,
): Promise<GraphLayout> {
  const layout = new GraphLayout();
  const rest = untilRest(layout);
  layout.start(nodeCount, edges, dimensions);
  await vi.runAllTimersAsync();
  await rest;
  return layout;
}

const zs = (positions: Float32Array) => Array.from(positions).filter((_, i) => i % 3 === 2);

function distance(p: Float32Array, a: number, b: number): number {
  return Math.hypot(
    p[a * 3]! - p[b * 3]!,
    p[a * 3 + 1]! - p[b * 3 + 1]!,
    p[a * 3 + 2]! - p[b * 3 + 2]!,
  );
}

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

describe("GraphLayout", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it.each<GraphDimensions>([2, 3])("lays the same graph out the same way in %iD", async (d) => {
    const first = await layOut(12, twoClusters(6), d);
    const second = await layOut(12, twoClusters(6), d);

    expect(first.positions).toHaveLength(36);
    expect(Array.from(second.positions)).toEqual(Array.from(first.positions));
    expect(zs(first.positions).every((z) => z === 0)).toBe(d === 2);
  });

  it.each<GraphDimensions>([2, 3])("keeps linked nodes close in %iD", async (d) => {
    const edges = twoClusters(8);
    const { positions } = await layOut(16, edges, d);

    const linked = new Set(edges.map((e) => `${e.source}-${e.target}`));
    const unlinked: number[] = [];
    for (let a = 0; a < 16; a++) {
      for (let b = a + 1; b < 16; b++) {
        if (!linked.has(`${a}-${b}`) && !linked.has(`${b}-${a}`)) {
          unlinked.push(distance(positions, a, b));
        }
      }
    }
    expect(mean(edges.map((e) => distance(positions, e.source, e.target)))).toBeLessThan(
      mean(unlinked),
    );
  });

  it.each<GraphDimensions>([2, 3])(
    "keeps linked nodes far enough apart to read their names in %iD",
    async (d) => {
      const edges = twoClusters(8);
      const { positions } = await layOut(16, edges, d);

      // d3's defaults (link 30, charge -30) put linked dots about 30 apart, so their names overlapped.
      expect(mean(edges.map((e) => distance(positions, e.source, e.target)))).toBeGreaterThan(
        LINK_DISTANCE * 0.8,
      );
    },
  );

  it("reports each batch of ticks and then the rest", async () => {
    const layout = new GraphLayout();
    const rest = untilRest(layout);
    layout.start(3, [{ source: 0, target: 1 }], 2);

    await vi.runAllTimersAsync();
    const events = await rest;

    expect(events.length).toBeGreaterThan(2);
    expect(events.slice(0, -1).every((e) => e === "tick")).toBe(true);
  });

  it("lays out again when the dimensions change", async () => {
    const layout = await layOut(12, twoClusters(6), 2);

    let rest = untilRest(layout);
    layout.setDimensions(3);
    await vi.runAllTimersAsync();
    await rest;
    expect(zs(layout.positions).some((z) => z !== 0)).toBe(true);

    rest = untilRest(layout);
    layout.setDimensions(2);
    await vi.runAllTimersAsync();
    await rest;
    expect(zs(layout.positions).every((z) => z === 0)).toBe(true);
  });

  it.each([
    ["no edges", 5],
    ["one node", 1],
    ["no node", 0],
  ])("comes to rest with %s", async (_, nodeCount) => {
    const layout = await layOut(nodeCount, [], 3);

    expect(layout.positions).toHaveLength(nodeCount * 3);
    expect(Array.from(layout.positions).every(Number.isFinite)).toBe(true);
  });

  it("ignores self-links and edges to nodes that do not exist", async () => {
    const layout = await layOut(
      2,
      [
        { source: 0, target: 0 },
        { source: 0, target: 7 },
      ],
      2,
    );

    expect(Array.from(layout.positions).every(Number.isFinite)).toBe(true);
  });

  it("sends no event after stop, also when stopped from a listener", async () => {
    const layout = new GraphLayout();
    const listener = vi.fn(() => layout.stop());
    layout.subscribe(listener);
    layout.start(4, [], 2);

    await vi.runAllTimersAsync();

    expect(listener).toHaveBeenCalledExactlyOnceWith("tick");
    layout.setDimensions(3);
    await vi.runAllTimersAsync();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("drops the messages of an earlier start and of earlier dimensions", () => {
    const ports: { receive: (m: LayoutMessage) => void; sent: LayoutCommand[] }[] = [];
    const layout = new GraphLayout((receive) => {
      const sent: LayoutCommand[] = [];
      ports.push({ receive, sent });
      return { send: (command) => sent.push(command), close: () => undefined };
    });
    const listener = vi.fn();
    layout.subscribe(listener);

    layout.start(1, [], 2);
    layout.start(2, [], 2);
    const first = ports[0]!.sent[0]!.run;
    ports[0]!.receive({ type: "tick", run: first, positions: new Float32Array(3) });
    ports[0]!.receive({ type: "rest", run: first });

    expect(listener).not.toHaveBeenCalled();
    expect(layout.positions).toHaveLength(6);

    const second = ports[1]!.sent[0]!.run;
    layout.setDimensions(3);
    ports[1]!.receive({ type: "rest", run: second });
    expect(listener).not.toHaveBeenCalled();

    ports[1]!.receive({ type: "rest", run: ports[1]!.sent[1]!.run });
    expect(listener).toHaveBeenCalledExactlyOnceWith("rest");
  });
});

describe("GraphLayout with placed nodes (#1227)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function laidOut(positions: number[], hold: boolean): Promise<Float32Array> {
    const layout = new GraphLayout();
    const rest = untilRest(layout);
    const fixed = Array.from({ length: positions.length / 3 }, () => hold);
    const placed = { positions: Float32Array.from(positions), fixed };
    layout.start(positions.length / 3, [{ source: 0, target: 1 }], 2, placed);
    await vi.runAllTimersAsync();
    await rest;
    return layout.positions;
  }

  it("keeps fixed nodes exactly and lays out the others", async () => {
    const result = await laidOut([100, 50, 0, -100, -50, 0, NaN, NaN, NaN], true);
    expect(Array.from(result.slice(0, 6))).toEqual([100, 50, 0, -100, -50, 0]);
    expect(Number.isFinite(result[6])).toBe(true);
  });

  it("is at rest at once when every node is fixed", async () => {
    const result = await laidOut([7, 8, 0, 9, 10, 0], true);
    expect(Array.from(result)).toEqual([7, 8, 0, 9, 10, 0]);
  });

  it("only starts there when the nodes are not fixed", async () => {
    const result = await laidOut([500, 0, 0, -500, 0, 0], false);
    expect(Math.abs(result[0]! - result[3]!)).toBeLessThan(200);
  });
});

describe("GraphLayout with groups (#1479)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function grouped(dimensions: GraphDimensions, groups?: number[]): Promise<Float32Array> {
    const layout = new GraphLayout();
    const rest = untilRest(layout);
    if (groups) layout.groups = groups;
    layout.start(20, [], dimensions);
    await vi.runAllTimersAsync();
    await rest;
    return layout.positions;
  }

  const within = (p: Float32Array) => {
    const d: number[] = [];
    for (let a = 0; a < 20; a++)
      for (let b = a + 1; b < 20; b++) if (a < 10 === b < 10) d.push(distance(p, a, b));
    return mean(d);
  };
  const between = (p: Float32Array) => {
    const d: number[] = [];
    for (let a = 0; a < 10; a++) for (let b = 10; b < 20; b++) d.push(distance(p, a, b));
    return mean(d);
  };
  const groups = Array.from({ length: 20 }, (_, i) => (i < 10 ? 0 : 1));

  it.each([2, 3] as const)("gathers two unlinked groups in %iD", async (dimensions) => {
    const p = await grouped(dimensions, groups);
    expect(within(p)).toBeLessThan(between(p));
  });

  it("does not gather without groups", async () => {
    const p = await grouped(2);
    expect(within(p)).toBeGreaterThan(between(p) * 0.8);
  });

  it("leaves notes of no group to the origin", async () => {
    const p = await grouped(
      2,
      Array.from({ length: 20 }, () => -1),
    );
    expect(Array.from(p).every(Number.isFinite)).toBe(true);
  });

  it("starts again from the positions with no node held when the groups change", async () => {
    const layout = new GraphLayout();
    const rest = untilRest(layout);
    layout.start(20, [], 2);
    await vi.runAllTimersAsync();
    await rest;
    expect(layout.regroup(layout.positions)).toBe(false);
    layout.groups = groups;
    const again = untilRest(layout);
    expect(layout.regroup(layout.positions)).toBe(true);
    expect(layout.regroup(layout.positions)).toBe(false);
    await vi.runAllTimersAsync();
    await again;
    expect(within(layout.positions)).toBeLessThan(between(layout.positions));
  });
});
