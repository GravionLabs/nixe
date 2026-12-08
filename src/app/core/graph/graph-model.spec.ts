import { describe, expect, it } from "vitest";
import type { VaultGraph } from "../file/backend";
import { nodeRadius, noteGraph, sameShape } from "./graph-model";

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
  it("keeps the notes and the links between them, and counts them", () => {
    const result = noteGraph(graph);
    expect(result.nodes.map((n) => [n.root, n.path, n.links])).toEqual([
      ["/v", "a.md", 2],
      ["/w", "a.md", 1],
      ["/v", "b.md", 1],
    ]);
    expect(result.edges).toEqual([
      { source: 0, target: 1 },
      { source: 2, target: 0 },
    ]);
    expect(new Set(result.nodes.map((n) => n.key)).size).toBe(3);
  });

  it("tells a changed shape from an unchanged one", () => {
    expect(sameShape(noteGraph(graph), noteGraph(graph))).toBe(true);
    expect(sameShape(noteGraph(graph), noteGraph({ ...graph, edges: [[0, 3]] }))).toBe(false);
  });

  it("grows a node with its links", () => {
    expect(nodeRadius(4)).toBeGreaterThan(nodeRadius(1));
    expect(nodeRadius(0)).toBeGreaterThan(0);
  });
});
