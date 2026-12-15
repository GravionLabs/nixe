import { describe, expect, it } from "vitest";
import type { VaultGraph } from "../file/backend";
import { groupKey, nodeKey, nodeRadius, noteGraph, radiusOf, sameShape } from "./graph-model";

const node = (path: string | null, kind: "note" | "attachment" | "unresolved", root = 0) => ({
  root,
  path,
  title: path ?? "missing",
  kind,
  tags: [],
});

const graph: VaultGraph = {
  roots: [
    { path: "/v", name: "v" },
    { path: "/w", name: "w" },
  ],
  nodes: [
    node("a.md", "note"),
    node("pic.png", "attachment"),
    node(null, "unresolved"),
    node("a.md", "note", 1),
    node("b.md", "note"),
  ],
  edges: [
    [0, 1],
    [0, 2],
    [0, 3],
    [4, 0],
  ],
};

describe("noteGraph", () => {
  it("keeps every node with its root, and counts the links", () => {
    const result = noteGraph(graph);
    expect(result.roots).toEqual(graph.roots);
    expect(result.nodes.map((n) => [n.root, n.path, n.kind, n.links])).toEqual([
      ["/v", "a.md", "note", 4],
      ["/v", "pic.png", "attachment", 1],
      ["/v", null, "unresolved", 1],
      ["/w", "a.md", "note", 1],
      ["/v", "b.md", "note", 1],
    ]);
    expect(result.edges).toContainEqual({ source: 4, target: 0 });
    expect(new Set(result.nodes.map((n) => n.key)).size).toBe(5);
  });

  it("tells a changed shape from an unchanged one", () => {
    expect(sameShape(noteGraph(graph), noteGraph(graph))).toBe(true);
    expect(sameShape(noteGraph(graph), noteGraph({ ...graph, edges: [[0, 3]] }))).toBe(false);
  });

  it("tells a group node of another count apart (#1477)", () => {
    const group = (count: number) => {
      const node = { key: groupKey("a"), root: "/v", path: null, title: "a", tags: [], links: 0 };
      return {
        roots: [],
        edges: [],
        nodes: [{ ...node, kind: "group" as const, group: "a", count }],
      };
    };
    expect(sameShape(group(2), group(2))).toBe(true);
    expect(sameShape(group(2), group(3))).toBe(false);
    expect(radiusOf(group(4).nodes[0]!)).toBe(7);
    expect(groupKey("a")).not.toBe(nodeKey("", "a"));
  });

  it("grows a node with its links", () => {
    expect(nodeRadius(4)).toBeGreaterThan(nodeRadius(1));
    expect(nodeRadius(0)).toBeGreaterThan(0);
    // A note without links is drawn smaller than one with a single link (#1348).
    expect(nodeRadius(0)).toBeLessThan(nodeRadius(1));
  });
});
