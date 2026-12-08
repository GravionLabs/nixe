import { describe, expect, it } from "vitest";

import { byLinks, neighborsOf } from "./graph-core";

const edge = (source: number, target: number) => ({ source, target });

describe("neighborsOf", () => {
  it("takes the neighbors of both directions and only the edges of the node", () => {
    // Edges 2 (0 → 2) and 4 (3 → 4) do not end at node 1.
    const edges = [edge(0, 1), edge(1, 2), edge(0, 2), edge(3, 1), edge(3, 4), edge(1, 0)];
    expect(neighborsOf(edges, 1)).toEqual({ nodes: [1, 0, 2, 3], edges: [0, 1, 3, 5] });
  });

  it("is only the node itself without links", () => {
    expect(neighborsOf([edge(0, 1)], 2)).toEqual({ nodes: [2], edges: [] });
  });
});

describe("byLinks", () => {
  const nodes = [{ links: 1 }, { links: 5 }, { links: 1 }, { links: 3 }];

  it("puts the best linked node first", () => {
    expect(byLinks(nodes)).toEqual([1, 3, 0, 2]);
    expect(byLinks(nodes, [2, 3])).toEqual([3, 2]);
  });
});
