import { describe, expect, it } from "vitest";

import type { MindMapNode } from "../file/backend";
import { NODE_HEIGHT, NODE_WIDTH, layoutMindMap, type PlacedNode } from "./mind-map-layout";

const node = (label: string, children: MindMapNode[] = []): MindMapNode => ({
  kind: "note",
  label,
  rootPath: "/v",
  path: `${label}.md`,
  heading: null,
  children,
});

/** A tree of uneven branches, the same on every run. */
function grown(depth: number, seed: { n: number }): MindMapNode {
  const id = seed.n++;
  const count = depth === 0 ? 0 : (id * 7) % 5;
  return node(
    `n${id}`,
    Array.from({ length: count }, () => grown(depth - 1, seed)),
  );
}

function overlaps(nodes: readonly PlacedNode[]): [string, string][] {
  const found: [string, string][] = [];
  nodes.forEach((a, i) => {
    for (const b of nodes.slice(i + 1))
      if (Math.abs(a.x - b.x) < NODE_WIDTH && Math.abs(a.y - b.y) < NODE_HEIGHT)
        found.push([a.node.label, b.node.label]);
  });
  return found;
}

describe("layoutMindMap", () => {
  it("lays out no two nodes over each other, also with folded branches", () => {
    const root = node(
      "root",
      [1, 6, 11, 16].map((n) => grown(4, { n: n * 100 + 4 })),
    );
    const all = layoutMindMap(root, new Set());
    expect(all.nodes.length).toBeGreaterThan(50);
    expect(overlaps(all.nodes)).toEqual([]);
    const folded = new Set(all.nodes.filter((_, i) => i % 3 === 1).map((n) => n.key));
    const some = layoutMindMap(root, folded);
    expect(some.nodes.length).toBeLessThan(all.nodes.length);
    expect(overlaps(some.nodes)).toEqual([]);
    for (const n of all.nodes) {
      expect(n.x + NODE_WIDTH).toBeLessThanOrEqual(all.width);
      expect(n.y + NODE_HEIGHT).toBeLessThanOrEqual(all.height);
    }
  });

  it("puts the topic left, its branches to the right and a parent between its children", () => {
    const { nodes } = layoutMindMap(node("t", [node("a"), node("b")]), new Set());
    const [t, a, b] = nodes;
    expect(t!.x).toBe(0);
    expect(a!.x).toBeGreaterThan(NODE_WIDTH);
    expect(b!.x).toBe(a!.x);
    expect(t!.y).toBe((a!.y + b!.y) / 2);
    expect([b!.level, b!.parent, b!.position, b!.siblings]).toEqual([2, 0, 2, 2]);
  });

  it("leaves out the children of a folded branch and keeps the keys of equal headings apart", () => {
    const root = node("t", [node("same", [node("x")]), node("same")]);
    const { nodes } = layoutMindMap(root, new Set());
    expect(new Set(nodes.map((n) => n.key)).size).toBe(nodes.length);
    const folded = layoutMindMap(root, new Set([nodes[1]!.key]));
    expect(folded.nodes.map((n) => n.node.label)).toEqual(["t", "same", "same"]);
    expect(folded.nodes[1]!.folded).toBe(true);
  });
});
