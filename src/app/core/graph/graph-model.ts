import type { RootArg, VaultGraph } from "../file/backend";
import type { GraphEdge } from "./graph-layout-core";

export interface NoteNode {
  /** Unique over all roots and stable between two reads. */
  readonly key: string;
  /** The folder of the note. */
  readonly root: string;
  /** Relative to `root`. */
  readonly path: string;
  readonly title: string;
  /** Number of links from and to the note. */
  readonly links: number;
}

/** What the Graph tab shows: the notes and the links between them. */
export interface NoteGraph {
  readonly nodes: readonly NoteNode[];
  readonly edges: readonly GraphEdge[];
}

/** Leaves out attachments, unresolved targets and the links to them. */
export function noteGraph(graph: VaultGraph, roots: readonly RootArg[] = graph.roots): NoteGraph {
  const kept = new Map<number, number>();
  const notes = graph.nodes.flatMap((node, i) => {
    if (node.kind !== "note" || node.path === null) return [];
    kept.set(i, kept.size);
    const root = roots[node.root]?.path ?? "";
    return [{ key: `${root}\n${node.path}`, root, path: node.path, title: node.title }];
  });
  const links = Array.from({ length: notes.length }, () => 0);
  const edges = graph.edges.flatMap(([from, to]) => {
    const source = kept.get(from);
    const target = kept.get(to);
    if (source === undefined || target === undefined) return [];
    links[source]!++;
    links[target]!++;
    return [{ source, target }];
  });
  return { nodes: notes.map((note, i) => ({ ...note, links: links[i]! })), edges };
}

/** True when both have the same notes in the same order with the same links. */
export function sameShape(a: NoteGraph, b: NoteGraph): boolean {
  return (
    a.nodes.length === b.nodes.length &&
    a.edges.length === b.edges.length &&
    a.nodes.every((node, i) => node.key === b.nodes[i]!.key) &&
    a.edges.every((e, i) => e.source === b.edges[i]!.source && e.target === b.edges[i]!.target)
  );
}

/** The radius of a node in layout units; it grows with the number of links. */
export function nodeRadius(links: number): number {
  return 4 + 2 * Math.sqrt(links);
}
