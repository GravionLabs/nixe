import { describe, expect, it } from "vitest";

import type { GraphNode } from "../file/backend";
import {
  DEFAULT_FILTER,
  byLinks,
  collapseGroups,
  colorGroups,
  GROUP_ZOOM,
  groupOf,
  groupsOpenAt,
  groupStarts,
  LARGE_GRAPH,
  filterGraph,
  neighborhood,
  foldersOf,
  neighborsOf,
  orphansByDefault,
  tagsOf,
  type GraphFilter,
} from "./graph-core";
import { groupKey, nodeKey, noteGraph, radiusOf } from "./graph-model";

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

const node = (path: string | null, tags: string[] = [], root = 0): GraphNode => ({
  root,
  path,
  title: path ?? "missing",
  kind: path === null ? "unresolved" : path.endsWith(".md") ? "note" : "attachment",
  tags,
});
const roots = [
  { path: "/v", name: "Vault" },
  { path: "/w", name: "Wiki" },
];

describe("filterGraph", () => {
  const graph = noteGraph({
    roots,
    nodes: [
      node("work/a.md", ["Project/x"]), // 0
      node("work/sub/b.md", ["project"]), // 1
      node("workshop/c.md", ["projects"]), // 2
      node("d.md"), // 3: no links
      node("work/pic.png"), // 4
      node(null), // 5
    ],
    edges: [
      [0, 1],
      [1, 2],
      [0, 4],
      [0, 5],
      [2, 4],
    ],
  });
  const filtered = (change: Partial<GraphFilter>, matches: string[] | null = null) => {
    const result = filterGraph(
      graph,
      { ...DEFAULT_FILTER, ...change },
      matches && new Set(matches.map((path) => nodeKey("/v", path))),
    );
    return {
      nodes: result.nodes.map((n) => n.title),
      edges: result.edges.map((e) => [
        result.nodes[e.source]!.title,
        result.nodes[e.target]!.title,
      ]),
    };
  };
  const [a, b, c, d] = ["work/a.md", "work/sub/b.md", "workshop/c.md", "d.md"];
  const ab = [a, b];
  const bc = [b, c];

  it("shows the notes and their links by default", () => {
    expect(filtered({})).toEqual({ nodes: [a, b, c, d], edges: [ab, bc] });
  });

  it("keeps a folder with its sub folders", () => {
    expect(filtered({ folder: "work" })).toEqual({ nodes: [a, b], edges: [ab] });
  });

  it("hides a folder with its sub folders and attachments, not one with the same beginning", () => {
    expect(filtered({ hidden: ["work"] })).toEqual({ nodes: [c, d], edges: [] });
    expect(filtered({ hidden: ["work/sub"] })).toEqual({ nodes: [a, c, d], edges: [] });
    expect(filtered({ hidden: ["work", "workshop"] })).toEqual({ nodes: [d], edges: [] });
    expect(filtered({ hidden: ["wor"] })).toEqual(filtered({}));
  });

  it("lets a hidden folder win over the folder and combines with the other filters", () => {
    expect(filtered({ folder: "work", hidden: ["work/sub"] })).toEqual({ nodes: [a], edges: [] });
    expect(filtered({ folder: "work", hidden: ["work"] })).toEqual({ nodes: [], edges: [] });
    expect(filtered({ hidden: ["work/sub"], tag: "project" })).toEqual({ nodes: [a], edges: [] });
  });

  it("keeps a tag with its nested tags, in any case", () => {
    expect(filtered({ tag: "project" })).toEqual({ nodes: [a, b], edges: [ab] });
  });

  it("keeps the notes of the query", () => {
    expect(filtered({}, [b!, c!, d!])).toEqual({ nodes: [b, c, d], edges: [bc] });
  });

  it("combines folder, tag and query with AND", () => {
    expect(filtered({ folder: "work", tag: "project" }, [b!, c!])).toEqual({
      nodes: [b],
      edges: [],
    });
  });

  it("starts orphans off above LARGE_GRAPH notes and on at the limit", () => {
    expect(LARGE_GRAPH).toBe(500);
    expect(orphansByDefault(LARGE_GRAPH)).toBe(true);
    expect(orphansByDefault(LARGE_GRAPH + 1)).toBe(false);
  });

  it("removes a node without an edge to a shown node when orphans are off", () => {
    expect(filtered({ orphans: false })).toEqual({ nodes: [a, b, c], edges: [ab, bc] });
    // b has links, but none to a shown node.
    expect(filtered({ orphans: false }, [b!, d!])).toEqual({ nodes: [], edges: [] });
  });

  it("removes the nodes with fewer links than minLinks, counted among the shown nodes", () => {
    expect(filtered({ minLinks: 0 })).toEqual(filtered({}));
    expect(filtered({ minLinks: 1 })).toEqual({ nodes: [a, b, c], edges: [ab, bc] });
    expect(filtered({ minLinks: 2 })).toEqual({ nodes: [b], edges: [] });
    expect(filtered({ minLinks: 3 })).toEqual({ nodes: [], edges: [] });
    // With attachments, a and c get a second link, and so does the picture.
    expect(filtered({ minLinks: 2, attachments: true }).nodes).toEqual([a, b, c, "work/pic.png"]);
    // b's link to c is gone with c, so b has one link.
    expect(filtered({ minLinks: 2 }, [a!, b!]).nodes).toEqual([]);
    // Orphans off still means at least 1, also with minLinks 0.
    expect(filtered({ minLinks: 0, orphans: false }).nodes).toEqual([a, b, c]);
  });

  it("adds attachments with their links", () => {
    expect(filtered({ attachments: true })).toEqual({
      nodes: [a, b, c, d, "work/pic.png"],
      edges: [ab, bc, [a, "work/pic.png"], [c, "work/pic.png"]],
    });
  });

  it("adds unresolved links", () => {
    expect(filtered({ unresolved: true })).toEqual({
      nodes: [a, b, c, d, "missing"],
      edges: [ab, bc, [a, "missing"]],
    });
  });

  it("counts the links of the shown nodes", () => {
    const result = filterGraph(graph, { ...DEFAULT_FILTER, folder: "work" });
    expect(result.nodes.map((n) => n.links)).toEqual([1, 1]);
  });

  it("lists folders and tags with their parents", () => {
    expect(foldersOf(graph)).toEqual(["work", "work/sub", "workshop"]);
    expect(tagsOf(graph)).toEqual(["Project", "Project/x", "projects"]);
  });
});

describe("colorGroups", () => {
  const vault = (nodes: GraphNode[]) => noteGraph({ roots, nodes, edges: [] });

  it("colors nothing by none", () => {
    const graph = vault([node("a/x.md"), node("y.md")]);
    expect(colorGroups(graph, graph, "none")).toEqual({
      groups: [-1, -1],
      legend: [],
      shared: false,
      more: 0,
    });
  });

  it("colors by root in the order of the roots, with their names", () => {
    const graph = vault([node("x.md", [], 1), node("y.md"), node("z.md", [], 1)]);
    expect(colorGroups(graph, graph, "root")).toEqual({
      groups: [1, 0, 1],
      legend: [
        { color: 0, name: "Vault" },
        { color: 1, name: "Wiki" },
      ],
      shared: false,
      more: 0,
    });
  });

  it("colors by top-level folder, the largest first; a note without folder keeps the node color (#1348)", () => {
    const graph = vault([node("b/x.md"), node("a/y.md"), node("a/deep/z.md"), node("top.md")]);
    expect(colorGroups(graph, graph, "folder")).toMatchObject({
      groups: [1, 0, 0, -1],
      legend: [
        { color: 0, name: "a" },
        { color: 1, name: "b" },
      ],
      shared: false,
      more: 0,
    });
  });

  it("gives the ninth group the shared color and counts it", () => {
    const graph = vault(Array.from({ length: 9 }, (_, i) => node(`f${i}/n.md`)));
    const result = colorGroups(graph, graph, "folder");
    expect(result.groups).toEqual([0, 1, 2, 3, 4, 5, 6, 7, -1]);
    expect(result.legend).toHaveLength(8);
    expect(result).toMatchObject({ shared: true, more: 1 });
  });

  it("takes the first tag of a note that is among the most used", () => {
    // t0 to t7 are on two notes each, `rare` on one.
    const common = Array.from({ length: 8 }, (_, i) => node(`${i}.md`, [`t${i}`]));
    const graph = vault([
      ...common,
      ...common.map((n, i) => ({ ...n, path: `again${i}.md` })),
      node("mixed.md", ["rare", "t3", "t1"]),
      node("only.md", ["lonely"]),
    ]);
    const result = colorGroups(graph, graph, "tag");
    // t1 and t3 are on one note more, so they have the first two colors.
    expect(result.groups.slice(-2)).toEqual([1, -1]);
    expect(result.legend[1]).toEqual({ color: 1, name: "#t3" });
    expect(result).toMatchObject({ shared: true, more: 1 });
  });

  it("keeps the colors of the whole graph when only a part shows", () => {
    const graph = vault([node("a/x.md"), node("a/y.md"), node("b/z.md")]);
    const shown = filterGraph(graph, { ...DEFAULT_FILTER, folder: "b" });
    expect(colorGroups(graph, shown, "folder")).toMatchObject({
      groups: [1],
      legend: [{ color: 1, name: "b" }],
    });
  });
});

describe("collapseGroups (#1477)", () => {
  const graph = noteGraph({
    roots,
    nodes: [
      node("a/x.md"), // 0
      node("a/y.md"), // 1
      node("b/z.md"), // 2
      node("top.md"), // 3
      node(null), // 4
      node("b/w.md"), // 5
    ],
    edges: [
      [0, 1],
      [0, 2],
      [1, 2],
      [2, 1],
      [3, 0],
      [5, 4],
      [3, 3],
    ],
  });
  const byFolder = groupOf(graph, "folder");

  it("makes one node per collapsed group and merges its edges", () => {
    const result = collapseGroups(graph, byFolder, new Set());
    expect(result.nodes.map((n) => [n.key, n.kind, n.title, n.count])).toEqual([
      [groupKey("a"), "group", "a", 2],
      [groupKey("b"), "group", "b", 2],
      [nodeKey("/v", "top.md"), "note", "top.md", undefined],
      [nodeKey("/v", "\nmissing"), "unresolved", "missing", undefined],
    ]);
    // a–a and top–top are self-links; a→b, b→a and a→b again are one edge.
    expect(result.edges).toEqual([edge(0, 1), edge(2, 0), edge(1, 3)]);
    expect(result.nodes.map((n) => n.links)).toEqual([2, 2, 1, 1]);
  });

  it("keeps the notes of an expanded group", () => {
    const result = collapseGroups(graph, byFolder, new Set(["a"]));
    expect(result.nodes.map((n) => n.title)).toEqual([
      "a/x.md",
      "a/y.md",
      "b",
      "top.md",
      "missing",
    ]);
    expect(result.edges).toEqual([edge(0, 1), edge(0, 2), edge(1, 2), edge(3, 0), edge(2, 4)]);
  });

  it("takes every group, not only those with a color, and gives the group node its color", () => {
    const many = noteGraph({
      roots,
      nodes: Array.from({ length: 10 }, (_, i) => node(`f${i}/n.md`)),
      edges: [],
    });
    const result = collapseGroups(many, groupOf(many, "folder"), new Set());
    expect(result.nodes.every((n) => n.kind === "group")).toBe(true);
    expect(result.nodes).toHaveLength(10);
    const colors = colorGroups(many, result, "folder");
    expect(colors.groups).toEqual([0, 1, 2, 3, 4, 5, 6, 7, -1, -1]);
    expect(colors).toMatchObject({ shared: true, more: 2 });
  });

  it("groups a note of several tags by its first tag with a color", () => {
    // t0 to t7 are on two notes each and take the eight colors; `rare` is on one.
    const common = Array.from({ length: 16 }, (_, i) => node(`${i}.md`, [`t${i % 8}`]));
    const tagged = noteGraph({
      roots,
      nodes: [...common, node("x.md", ["rare", "t3"])],
      edges: [],
    });
    const result = collapseGroups(tagged, groupOf(tagged, "tag"), new Set());
    expect(result.nodes.find((n) => n.title === "#t3")?.count).toBe(3);
    expect(result.nodes.map((n) => n.title)).not.toContain("#rare");
  });

  it("grows a group node with its count", () => {
    const result = collapseGroups(graph, byFolder, new Set());
    expect(radiusOf(result.nodes[0]!)).toBeCloseTo(4 + 1.5 * Math.SQRT2);
  });
});

describe("groupStarts (#1477)", () => {
  const graph = noteGraph({
    roots,
    nodes: [node("a/x.md"), node("a/y.md"), node("top.md")],
    edges: [],
  });
  const byFolder = groupOf(graph, "folder");
  const collapsed = collapseGroups(graph, byFolder, new Set());

  it("starts the notes of an expanded group near the place of its node", () => {
    const starts = groupStarts(
      collapsed,
      new Float32Array([10, 20, 0, 50, 50, 0]),
      graph,
      byFolder,
    );
    expect([...starts.keys()]).toEqual([0, 1]);
    for (const [x, y] of starts.values()) {
      expect(Math.hypot(x - 10, y - 20)).toBeLessThan(2);
    }
    expect(starts.get(0)).not.toEqual(starts.get(1));
  });

  it("starts a collapsed group at the mean of its notes", () => {
    const starts = groupStarts(
      graph,
      new Float32Array([0, 0, 0, 10, 20, 4, 99, 99, 0]),
      collapsed,
      byFolder,
    );
    expect([...starts]).toEqual([[0, [5, 10, 2]]]);
  });
});

describe("neighborhood (#1231)", () => {
  // 0 → 1 → 2 → 3, 4 → 0, and the cycle closes with 2 → 0; 5 has no link.
  const graph = noteGraph({
    roots,
    nodes: ["a", "b", "c", "d", "e", "f"].map((name) => node(`${name}.md`)),
    edges: [
      [0, 1],
      [1, 2],
      [2, 3],
      [4, 0],
      [2, 0],
    ],
  });
  const paths = (depth: number, from = 0) =>
    neighborhood(graph, from, depth).nodes.map((n) => n.path);

  it("takes what the note links to and is linked from at depth 1", () => {
    expect(paths(1)).toEqual(["a.md", "b.md", "c.md", "e.md"]);
  });

  it("adds their neighbors at depth 2 and ends at a cycle", () => {
    expect(paths(2)).toEqual(["a.md", "b.md", "c.md", "d.md", "e.md"]);
    expect(paths(5)).toEqual(paths(2));
  });

  it("keeps the edges between the shown nodes and counts the links of those", () => {
    const part = neighborhood(graph, 3, 1);
    expect(part.edges).toEqual([edge(0, 1)]);
    expect(part.nodes.map((n) => n.links)).toEqual([1, 1]);
    expect(paths(5, 5)).toEqual(["f.md"]);
  });

  it("stays in the filtered graph although the filters hide it, also without orphans", () => {
    const keep = graph.nodes[5]!.key;
    const filter = { ...DEFAULT_FILTER, folder: "x", orphans: false };
    expect(filterGraph(graph, filter, null, keep).nodes.map((n) => n.path)).toEqual(["f.md"]);
  });

  it("stays although its folder is hidden, and its hidden neighbors do not show", () => {
    const small = noteGraph({
      roots,
      nodes: [node("x/a.md"), node("x/b.md"), node("c.md")],
      edges: [
        [0, 1],
        [0, 2],
      ],
    });
    const filter = { ...DEFAULT_FILTER, hidden: ["x"] };
    const shown = filterGraph(small, filter, null, small.nodes[0]!.key);
    expect(shown.nodes.map((n) => n.path)).toEqual(["x/a.md", "c.md"]);
    expect(shown.edges).toHaveLength(1);
  });

  it("stays at every minLinks", () => {
    const keep = graph.nodes[3]!.key;
    const filter = { ...DEFAULT_FILTER, minLinks: 10 };
    expect(filterGraph(graph, filter, null, keep).nodes.map((n) => n.title)).toEqual(["d.md"]);
  });
});

describe("groupsOpenAt (#1478)", () => {
  it("opens past GROUP_ZOOM × 1.25 and closes below GROUP_ZOOM", () => {
    expect(groupsOpenAt(GROUP_ZOOM * 1.25 - 0.01, false)).toBe(false);
    expect(groupsOpenAt(GROUP_ZOOM * 1.25, false)).toBe(true);
    expect(groupsOpenAt(GROUP_ZOOM, true)).toBe(true);
    expect(groupsOpenAt(GROUP_ZOOM - 0.01, true)).toBe(false);
  });
});
