/** Questions about a graph, without drawing it. */
import type { GraphEdge } from "./graph-layout-core";
import { groupKey, withLinks, type NoteGraph, type NoteNode } from "./graph-model";

/** What narrows the graph. An empty text filters nothing. */
export interface GraphFilter {
  /** A folder relative to its root; its sub folders count too. */
  readonly folder: string;
  /** Folders relative to their root whose nodes do not show, sub folders included; wins over `folder`. */
  readonly hidden: readonly string[];
  /** A tag without `#`; its nested tags count too. */
  readonly tag: string;
  /** In the syntax of the Search view; the backend answers it. */
  readonly query: string;
  /**
   * Nodes without a link to a shown node stay when true. Undefined until the user chooses: the
   * caller resolves it with `orphansByDefault` for the size of the vault; here it counts as on.
   */
  readonly orphans?: boolean;
  /** Nodes with fewer links to shown nodes than this are removed; 0 changes nothing. */
  readonly minLinks: number;
  readonly attachments: boolean;
  readonly unresolved: boolean;
}

export const DEFAULT_FILTER: GraphFilter = {
  folder: "",
  hidden: [],
  tag: "",
  query: "",
  minLinks: 0,
  attachments: false,
  unresolved: false,
};

/** A vault with more notes than this starts with *Orphans* off. */
export const LARGE_GRAPH = 500;

/** The start value of *Orphans* for a vault of `notes` notes. */
export function orphansByDefault(notes: number): boolean {
  return notes <= LARGE_GRAPH;
}

/**
 * The nodes that pass every filter and the edges between them. `matches` are the keys of the notes
 * the query found; null without a query. The node with the key `keep` passes in any case.
 */
export function filterGraph(
  graph: NoteGraph,
  filter: GraphFilter,
  matches: ReadonlySet<string> | null = null,
  keep: string | null = null,
): NoteGraph {
  const folder = filter.folder && `${filter.folder}/`;
  const hidden = filter.hidden.map((name) => `${name}/`);
  const tag = filter.tag.toLowerCase();
  const tagged = (name: string) => {
    const lower = name.toLowerCase();
    return lower === tag || lower.startsWith(`${tag}/`);
  };
  const passes = (node: NoteNode) =>
    node.key === keep ||
    ((node.kind !== "attachment" || filter.attachments) &&
      (node.kind !== "unresolved" || filter.unresolved) &&
      (!folder || (node.path?.startsWith(folder) ?? false)) &&
      !hidden.some((prefix) => node.path?.startsWith(prefix)) &&
      (!tag || node.tags.some(tagged)) &&
      (!matches || matches.has(node.key)));

  const passed = graph.nodes.map(passes);
  const between = graph.edges.filter((e) => passed[e.source] && passed[e.target]);
  // Distinct neighbors among the passed nodes; a loop or a second edge to the same one counts once.
  const neighbors = graph.nodes.map(() => new Set<number>());
  for (const { source, target } of between) {
    if (source === target) continue;
    neighbors[source]!.add(target);
    neighbors[target]!.add(source);
  }
  const least = Math.max(filter.minLinks, filter.orphans === false ? 1 : 0);
  return subgraph(
    graph,
    (i) => passed[i]! && (neighbors[i]!.size >= least || graph.nodes[i]!.key === keep),
    between,
  );
}

/** The nodes of `graph` that `has` names, in their order, and the `edges` between them. */
function subgraph(
  graph: NoteGraph,
  has: (index: number) => boolean,
  edges: readonly GraphEdge[],
): NoteGraph {
  const index = new Map<number, number>();
  const nodes = graph.nodes.filter((_, i) => {
    if (!has(i)) return false;
    index.set(i, index.size);
    return true;
  });
  const kept = edges.flatMap(({ source, target }) => {
    const from = index.get(source);
    const to = index.get(target);
    return from === undefined || to === undefined ? [] : [{ source: from, target: to }];
  });
  return { roots: graph.roots, nodes: withLinks(nodes, kept), edges: kept };
}

/** The deepest neighborhood a local graph shows. */
export const MAX_DEPTH = 5;

/**
 * `node` and every node at most `depth` links away from it, links counted in both directions, with
 * all edges between them.
 */
export function neighborhood(graph: NoteGraph, node: number, depth: number): NoteGraph {
  const next = graph.nodes.map((): number[] => []);
  for (const { source, target } of graph.edges) {
    next[source]!.push(target);
    next[target]!.push(source);
  }
  const found = new Set([node]);
  let rim = [node];
  for (let step = 0; step < depth && rim.length > 0; step++) {
    rim = rim.flatMap((from) =>
      next[from]!.filter((to) => {
        if (found.has(to)) return false;
        found.add(to);
        return true;
      }),
    );
  }
  return subgraph(graph, (i) => found.has(i), graph.edges);
}

/** Every folder that holds a node, with its parents, by name. */
export function foldersOf(graph: NoteGraph): string[] {
  const folders = new Set<string>();
  for (const { path } of graph.nodes) {
    const parts = path?.split("/") ?? [];
    for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join("/"));
  }
  return [...folders].sort((a, b) => a.localeCompare(b));
}

/** Every tag of a note, with its parents, by name; two spellings are one tag. */
export function tagsOf(graph: NoteGraph): string[] {
  const tags = new Map<string, string>();
  for (const node of graph.nodes) {
    for (const tag of node.tags) {
      const parts = tag.split("/");
      for (let i = 1; i <= parts.length; i++) {
        const name = parts.slice(0, i).join("/");
        if (!tags.has(name.toLowerCase())) tags.set(name.toLowerCase(), name);
      }
    }
  }
  return [...tags.values()].sort((a, b) => a.localeCompare(b));
}

export type ColorBy = "none" | "folder" | "tag" | "root";

/** Below this many pixels per layout unit *Groups* in *Auto* has every group collapsed (#1478). */
export const GROUP_ZOOM = 0.8;
/** Zoomed in past `GROUP_ZOOM` times this, *Auto* expands the groups in view; the gap keeps the edge calm. */
export const GROUP_HYSTERESIS = 1.25;

/** Whether *Auto* has the groups open at `zoom`, given whether it had them open (hysteresis). */
export function groupsOpenAt(zoom: number, open: boolean): boolean {
  return zoom >= (open ? GROUP_ZOOM : GROUP_ZOOM * GROUP_HYSTERESIS);
}

/** How many groups have a color of their own: `--nixe-graph-group-1` to `-8`. */
export const GROUP_COLORS = 8;

export interface Coloring {
  /** Per shown node: its color, 0 to 7, or -1 for the shared one. */
  readonly groups: readonly number[];
  /** The groups with a color of their own that have a shown node, in the order of the colors. */
  readonly legend: readonly { readonly color: number; readonly name: string }[];
  /** True when a shown node has the shared color. */
  readonly shared: boolean;
  /** How many groups of the shown nodes got no color of their own. */
  readonly more: number;
}

export interface Group {
  readonly id: string;
  readonly name: string;
}

/** The groups a node belongs to; the first one with a color decides. */
function groupsOf(graph: NoteGraph, node: NoteNode, by: ColorBy): Group[] {
  if (node.kind === "group") return by === "none" ? [] : [{ id: node.group!, name: node.title }];
  if (by === "root") {
    const name = graph.roots.find((root) => root.path === node.root)?.name ?? node.root;
    return [{ id: node.root, name }];
  }
  if (by === "folder") {
    const slash = node.path?.indexOf("/") ?? -1;
    const folder = slash < 0 ? "" : node.path!.slice(0, slash);
    return folder ? [{ id: folder, name: folder }] : [];
  }
  if (by === "tag") return node.tags.map((tag) => ({ id: tag.toLowerCase(), name: `#${tag}` }));
  return [];
}

/** The groups with a color of their own and the color of each, by group id. */
function rankGroups(
  graph: NoteGraph,
  by: ColorBy,
): { ranked: { group: Group; notes: number }[]; colors: Map<string, number> } {
  const found = new Map<string, { group: Group; notes: number }>();
  for (const node of graph.nodes) {
    // A tag written twice in two spellings counts once.
    const own = new Map(groupsOf(graph, node, by).map((group) => [group.id, group]));
    for (const group of own.values()) {
      const entry = found.get(group.id) ?? { group, notes: 0 };
      if (node.kind === "note") entry.notes++;
      found.set(group.id, entry);
    }
  }
  const order = (id: string) => graph.roots.findIndex((root) => root.path === id);
  const ranked = [...found.values()]
    .sort((a, b) =>
      by === "root"
        ? order(a.group.id) - order(b.group.id)
        : b.notes - a.notes || a.group.name.localeCompare(b.group.name),
    )
    .slice(0, GROUP_COLORS);
  const colors = new Map(ranked.map(({ group }, color) => [group.id, color]));
  return { ranked, colors };
}

/**
 * Colors the nodes of `shown`. The colors are given over all of `graph`, so a filter does not change
 * them: to the roots in their order, else to the folders or tags with the most notes.
 */
export function colorGroups(graph: NoteGraph, shown: NoteGraph, by: ColorBy): Coloring {
  const { ranked, colors } = rankGroups(graph, by);
  const used = new Set<number>();
  const others = new Set<string>();
  let shared = false;
  const groups = shown.nodes.map((node) => {
    const own = groupsOf(shown, node, by);
    const first = own.find((group) => colors.has(group.id));
    if (first) {
      const color = colors.get(first.id)!;
      used.add(color);
      return color;
    }
    // A note without a folder or tag keeps the node color and is no "Other" in the legend (#1348).
    if (own.length > 0) shared = true;
    for (const group of own) others.add(group.id);
    return -1;
  });
  const legend = ranked.flatMap(({ group }, color) =>
    used.has(color) ? [{ color, name: group.name }] : [],
  );
  return { groups, legend, shared, more: others.size };
}

/**
 * The group of a node by `by`, over all of `graph`: the first of its groups with a color, else its first
 * one; null for a node of no group.
 */
export function groupOf(graph: NoteGraph, by: ColorBy): (node: NoteNode) => Group | null {
  const { colors } = rankGroups(graph, by);
  return (node) => {
    const own = groupsOf(graph, node, by);
    return own.find((group) => colors.has(group.id)) ?? own[0] ?? null;
  };
}

/**
 * `shown` with every group that is not `expanded` as one node of kind `group` at the place of its first
 * node, counting its nodes. The nodes of an expanded group and of no group stay; one edge joins two
 * nodes when any of what they stand for are linked, never a node to itself (#1477).
 */
export function collapseGroups(
  shown: NoteGraph,
  groupOf: (node: NoteNode) => Group | null,
  expanded: ReadonlySet<string>,
): NoteGraph {
  const nodes: Omit<NoteNode, "links">[] = [];
  const counts: number[] = [];
  const groupIndex = new Map<string, number>();
  const index = shown.nodes.map((node) => {
    const group = node.kind === "group" ? null : groupOf(node);
    if (!group || expanded.has(group.id)) {
      nodes.push(node);
      counts.push(0);
      return nodes.length - 1;
    }
    let at = groupIndex.get(group.id);
    if (at === undefined) {
      at = nodes.length;
      groupIndex.set(group.id, at);
      nodes.push({
        key: groupKey(group.id),
        root: node.root,
        path: null,
        title: group.name,
        kind: "group",
        tags: [],
        group: group.id,
      });
      counts.push(0);
    }
    counts[at]!++;
    return at;
  });
  const seen = new Set<string>();
  const edges: GraphEdge[] = [];
  for (const edge of shown.edges) {
    const source = index[edge.source]!;
    const target = index[edge.target]!;
    const pair = source < target ? `${source} ${target}` : `${target} ${source}`;
    if (source === target || seen.has(pair)) continue;
    seen.add(pair);
    edges.push({ source, target });
  }
  const counted = nodes.map((node, i) =>
    node.kind === "group" ? { ...node, count: counts[i]! } : node,
  );
  return { roots: shown.roots, nodes: withLinks(counted, edges), edges };
}

/**
 * Where the nodes of `next` start when groups expand or collapse, by index into `next.nodes`: the nodes
 * of a group that showed as one node in `previous` start at its place, a little apart; a group node new
 * in `next` starts at the mean of the places its nodes had in `previous`. `positions` are x, y, z per
 * node of `previous`.
 */
export function groupStarts(
  previous: NoteGraph,
  positions: Float32Array,
  next: NoteGraph,
  groupOf: (node: NoteNode) => Group | null,
): Map<number, [number, number, number]> {
  const before = new Map(previous.nodes.map((node, i) => [node.key, i]));
  const at = (i: number): [number, number, number] => [
    positions[i * 3] ?? 0,
    positions[i * 3 + 1] ?? 0,
    positions[i * 3 + 2] ?? 0,
  ];
  // The mean place of the nodes of each group in `previous`.
  const sums = new Map<string, { sum: [number, number, number]; count: number }>();
  previous.nodes.forEach((node, i) => {
    if (node.kind === "group") return;
    const group = groupOf(node);
    if (!group) return;
    const entry = sums.get(group.id) ?? { sum: [0, 0, 0], count: 0 };
    const [x, y, z] = at(i);
    entry.sum = [entry.sum[0] + x, entry.sum[1] + y, entry.sum[2] + z];
    entry.count++;
    sums.set(group.id, entry);
  });
  const starts = new Map<number, [number, number, number]>();
  let spread = 0;
  next.nodes.forEach((node, i) => {
    if (before.has(node.key)) return;
    if (node.kind === "group") {
      const entry = sums.get(node.group!);
      if (entry) starts.set(i, entry.sum.map((v) => v / entry.count) as [number, number, number]);
      return;
    }
    const group = groupOf(node);
    const from = group && before.get(groupKey(group.id));
    if (from === null || from === undefined) return;
    // Apart by a golden angle, so the layout does not start with nodes on top of each other.
    const angle = spread * 2.39996;
    const reach = 0.5 * Math.sqrt(++spread);
    const [x, y, z] = at(from);
    starts.set(i, [x + reach * Math.cos(angle), y + reach * Math.sin(angle), z]);
  });
  return starts;
}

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
