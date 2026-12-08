/** Questions about the links of a graph, without drawing it. */
import type { GraphEdge } from "./graph-layout-core";

/** The part of a graph that stands out; indices into its nodes and edges. */
export interface Emphasis {
  readonly nodes: readonly number[];
  readonly edges: readonly number[];
}

/** `node` first, then its neighbors in both directions, and the edges between it and them. */
export function neighborsOf(edges: readonly GraphEdge[], node: number): Emphasis {
  const nodes = new Set([node]);
  const touching: number[] = [];
  edges.forEach(({ source, target }, i) => {
    if (source !== node && target !== node) return;
    nodes.add(source).add(target);
    touching.push(i);
  });
  return { nodes: [...nodes], edges: touching };
}

/** `indices` with the best linked node first; equally linked ones keep their order. */
export function byLinks(
  nodes: readonly { readonly links: number }[],
  indices: readonly number[] = nodes.map((_, i) => i),
): number[] {
  return [...indices].sort((a, b) => nodes[b]!.links - nodes[a]!.links);
}
