/** The types of the mind map and the vault graph (index/mind_map.rs, index/graph.rs). */

import type { RootArg } from "./backend-vault";

/** Where a mind map starts: a note (`root` is the folder of its root) or a search query. */
export type MindMapStart = { note: { root: string; path: string } } | { query: string };

/** A node of a mind map; `rootPath` and `path` are null for the topic of a query. */
export interface MindMapNode {
  kind: "topic" | "note" | "heading";
  label: string;
  rootPath: string | null;
  path: string | null;
  heading: string | null;
  children: MindMapNode[];
}

export interface MindMap {
  root: MindMapNode;
  /** Something was left out because of a limit. */
  truncated: boolean;
}

/** A node of the vault graph (index/graph.rs `GraphNode`). */
export interface GraphNode {
  /** Position of its root in `VaultGraph.roots`. */
  root: number;
  /** Relative to that root; null for an unresolved target. */
  path: string | null;
  /** Title of a note, name of an attachment, written target of an unresolved link. */
  title: string;
  kind: "note" | "attachment" | "unresolved";
  tags: string[];
}

export interface VaultGraph {
  roots: RootArg[];
  nodes: GraphNode[];
  /** `[source, target]`, positions in `nodes`. */
  edges: [number, number][];
}

/** A note that matches a graph filter; `root` is the position of its root in the sent roots. */
export interface GraphMatch {
  root: number;
  path: string;
}
