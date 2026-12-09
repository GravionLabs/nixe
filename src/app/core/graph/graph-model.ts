import type { GraphNode, RootArg, VaultGraph } from "../file/backend";
import type { GraphEdge } from "./graph-layout-core";

/** A node of the graph: a note, an attachment or the target of an unresolved link. */
export interface NoteNode {
  /** Unique over all roots and stable between two reads. */
  readonly key: string;
  /** The folder of the node. */
  readonly root: string;
  /** Relative to `root`; null for an unresolved link, which has no file. */
  readonly path: string | null;
  readonly title: string;
  readonly kind: GraphNode["kind"];
  readonly tags: readonly string[];
  /** Number of links from and to the node. */
  readonly links: number;
}

/** Nodes and the links between them. */
export interface NoteGraph {
  /** The folders of the vault or workspace, in their order. */
  readonly roots: readonly RootArg[];
  readonly nodes: readonly NoteNode[];
  readonly edges: readonly GraphEdge[];
}

/** The key of a file below `root`; a path never starts with a line break. */
export function nodeKey(root: string, path: string): string {
  return `${root}\n${path}`;
}

/** `nodes` with the number of `edges` at each of them. */
export function withLinks(
  nodes: readonly Omit<NoteNode, "links">[],
  edges: readonly GraphEdge[],
): NoteNode[] {
  const links = Array.from({ length: nodes.length }, () => 0);
  for (const { source, target } of edges) {
    links[source]!++;
    links[target]!++;
  }
  return nodes.map((node, i) => ({ ...node, links: links[i]! }));
}

/** Everything the backend found; `filterGraph` decides what shows. */
export function noteGraph(graph: VaultGraph): NoteGraph {
  const nodes = graph.nodes.map(({ root: at, path, title, kind, tags }) => {
    const root = graph.roots[at]?.path ?? "";
    const key = path === null ? nodeKey(root, `\n${title}`) : nodeKey(root, path);
    return { key, root, path, title, kind, tags };
  });
  const edges = graph.edges.map(([source, target]) => ({ source, target }));
  return { roots: graph.roots, nodes: withLinks(nodes, edges), edges };
}

/** True when both have the same nodes in the same order with the same links. */
export function sameShape(a: NoteGraph, b: NoteGraph): boolean {
  return (
    a.nodes.length === b.nodes.length &&
    a.edges.length === b.edges.length &&
    a.nodes.every((node, i) => node.key === b.nodes[i]!.key) &&
    a.edges.every((e, i) => e.source === b.edges[i]!.source && e.target === b.edges[i]!.target)
  );
}

/** The radius of a node without links: smaller, so the linked notes stand out (#1348). */
export const ORPHAN_RADIUS = 3;

/** The radius of a node in layout units; it grows with the number of links. */
export function nodeRadius(links: number): number {
  // 1.5 instead of 2: a hub of 100 links is 19 rather than 24, so it does not crush its neighbors (#1351).
  return links === 0 ? ORPHAN_RADIUS : 4 + 1.5 * Math.sqrt(links);
}
