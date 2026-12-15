import { byLinks, neighborsOf } from "../../core/graph/graph-core";
import type { NoteGraph } from "../../core/graph/graph-model";

/** From this many pixels per layout unit the graph is zoomed in and names the best linked notes. */
export const NAME_ZOOM = 1.5;
/** At most this many names at the best linked notes in view. */
export const MAX_NAMES = 40;
/** Zoomed out, the names of this many of the best linked notes still show (#1350). */
export const HUB_NAMES = 8;
/** A note with at least this many links is a hub whose name shows at every zoom. */
export const HUB_LINKS = 3;
/** At most this many names at the hovered note and its neighbors. */
export const MAX_HOVER_NAMES = 30;

/**
 * The nodes that want a name, best first, and how many names at most: the hovered node and its neighbors;
 * else the best `ranked` notes once zoomed in, zoomed out only the hubs.
 */
export function wantedNames(
  graph: NoteGraph,
  ranked: readonly number[],
  hovered: number | null,
  zoom: number,
): { wanted: readonly number[]; most: number } {
  if (hovered !== null) {
    const [node, ...neighbors] = neighborsOf(graph.edges, hovered).nodes;
    return { wanted: [node!, ...byLinks(graph.nodes, neighbors)], most: MAX_HOVER_NAMES };
  }
  const hubs = ranked.slice(0, HUB_NAMES).filter((index) => graph.nodes[index]!.links >= HUB_LINKS);
  return { wanted: zoom >= NAME_ZOOM ? ranked : hubs, most: MAX_NAMES };
}
