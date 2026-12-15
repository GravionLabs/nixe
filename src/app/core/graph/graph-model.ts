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
  /** A `group` stands for the collapsed notes of one group of *Color by* (#1477). */
  readonly kind: GraphNode["kind"] | "group";
  readonly tags: readonly string[];
  /** Number of links from and to the node. */
  readonly links: number;
  /** A group node: the id of its group. */
  readonly group?: string;
  /** A group node: how many shown nodes it stands for. */
  readonly count?: number;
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

/** The key of the node of a collapsed group; no file key starts with a line break. */
export function groupKey(id: string): string {
  return `\ngroup\n${id}`;
}

/** True when both have the same nodes in the same order, of the same size, with the same links. */
export function sameShape(a: NoteGraph, b: NoteGraph): boolean {
  return (
    a.nodes.length === b.nodes.length &&
    a.edges.length === b.edges.length &&
    a.nodes.every((node, i) => node.key === b.nodes[i]!.key && node.count === b.nodes[i]!.count) &&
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

/** The radius of `node`: a group grows with its notes, as a note with its links. */
export function radiusOf(node: NoteNode): number {
  return node.kind === "group" ? 4 + 1.5 * Math.sqrt(node.count ?? 0) : nodeRadius(node.links);
}
