import { computed, signal, type Signal } from "@angular/core";

import type { Size } from "../../core/graph/graph-camera";
import {
  collapseGroups,
  groupOf,
  groupStarts,
  groupsOpenAt,
  type ColorBy,
  type Group,
} from "../../core/graph/graph-core";
import type { NoteGraph, NoteNode } from "../../core/graph/graph-model";
import type { ScreenNode } from "../../core/graph/graph-renderer";

/** The name of an expanded group, over the middle of its notes; a click collapses it. */
export interface GroupName {
  readonly id: string;
  readonly title: string;
  readonly x: number;
  readonly y: number;
}

/** *Auto* waits this many ms after the last zoom or pan before it changes the groups (#1478). */
export const AUTO_DELAY = 250;

/** What *Auto* reads of the view. */
interface View {
  readonly graph: NoteGraph;
  readonly zoom: number;
  readonly screen: (index: number) => ScreenNode | null;
  readonly size: Size;
}

/** The group of a node, or null. */
type Grouping = (node: NoteNode) => Group | null;

/** The switch *Groups* of a Graph tab: which groups are expanded and where their nodes start (#1477). */
export class GraphGroups {
  /** The ids of the groups whose notes show instead of their group node. */
  readonly expanded = signal<ReadonlySet<string>>(new Set());
  /** The group of each node while the switch is on, by *Color by*, with *None* by folder; else null. */
  private readonly grouping: Signal<Grouping | null>;
  /** True while *Auto* has the groups in view open. */
  private open = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The grouping the last graph was drawn with. */
  private drawn: Grouping | null = null;
  /** Per node of the last graph: the id of its expanded group, or null. */
  private members: readonly (string | null)[] = [];

  /** The local graph of `choice` ignores the switch. */
  constructor(
    graph: () => NoteGraph | null,
    choice: () => { readonly groups: boolean; readonly local: boolean },
    colorBy: () => ColorBy,
  ) {
    this.grouping = computed(() => {
      const whole = graph();
      const { groups, local } = choice();
      if (!whole || !groups || local) return null;
      const by = colorBy();
      return groupOf(whole, by === "none" ? "folder" : by);
    });
  }

  /** `shown` with every group that is not expanded as one node, while the switch is on. */
  collapse(shown: NoteGraph): NoteGraph {
    const grouping = this.grouping();
    return grouping ? collapseGroups(shown, grouping, this.expanded()) : shown;
  }

  /** Shows the notes of the group `id` in place of its node. */
  expand(id: string): void {
    this.expanded.update((ids) => new Set(ids).add(id));
  }

  /** Shows the notes of the groups `ids` in place of their nodes; nothing changes when all show already. */
  expandAll(ids: Iterable<string>): void {
    const open = this.expanded();
    const more = [...ids].filter((id) => !open.has(id));
    if (more.length > 0) this.expanded.set(new Set([...open, ...more]));
  }

  /** Folds the expanded group `id` into its node again. */
  fold(id: string): void {
    this.expanded.update((ids) => new Set([...ids].filter((other) => other !== id)));
  }

  foldAll(): void {
    this.open = false;
    this.expanded.set(new Set());
  }

  /** After `delay` ms without another call, when `on`, follows the view `read` returns. */
  schedule(on: boolean, delay: number, read: () => View | null): void {
    this.cancel();
    if (!on) return;
    this.timer = setTimeout(() => {
      const view = read();
      if (view) this.follow(view.graph, view.zoom, view.screen, view.size);
    }, delay);
  }

  cancel(): void {
    clearTimeout(this.timer);
  }

  /**
   * *Auto* (#1478): at `zoom` all groups fold, or the groups of `graph` whose node is in view expand.
   * The zoom has a hysteresis (`groupsOpenAt`).
   */
  follow(
    graph: NoteGraph,
    zoom: number,
    screen: (index: number) => ScreenNode | null,
    size: Size,
  ): void {
    this.open = groupsOpenAt(zoom, this.open);
    if (!this.open) {
      if (this.expanded().size > 0) this.foldAll();
      return;
    }
    const inView: string[] = [];
    graph.nodes.forEach((node, index) => {
      const at = node.kind === "group" ? screen(index) : null;
      if (at && at.x >= 0 && at.y >= 0 && at.x <= size.width && at.y <= size.height) {
        inView.push(node.group!);
      }
    });
    this.expandAll(inView);
  }

  /**
   * `next` is drawn after `previous`, which was at `positions` (null when nothing of it counts): the start
   * places of the nodes of `next` that groups moved, by index. The notes of an expanded group start at its
   * node, a folded group at the mean of its notes.
   */
  draw(
    previous: NoteGraph | null,
    positions: Float32Array,
    next: NoteGraph,
  ): Map<number, [number, number, number]> {
    const grouping = this.grouping();
    const from = grouping ?? this.drawn;
    this.drawn = grouping;
    const expanded = this.expanded();
    this.members = next.nodes.map((node) => {
      const id = node.kind === "group" ? null : (grouping?.(node)?.id ?? null);
      return id !== null && expanded.has(id) ? id : null;
    });
    return from && previous ? groupStarts(previous, positions, next, from) : new Map();
  }

  /** The name of each expanded group of `graph` over the middle of its notes in view. */
  names(graph: NoteGraph, screen: (index: number) => ScreenNode | null, size: Size): GroupName[] {
    const sums = new Map<string, GroupName & { count: number }>();
    this.members.forEach((id, index) => {
      const at = id === null ? null : screen(index);
      if (!at || at.x < 0 || at.y < 0 || at.x > size.width || at.y > size.height) return;
      const title = this.drawn?.(graph.nodes[index]!)?.name ?? id!;
      const sum = sums.get(id!) ?? { id: id!, title, x: 0, y: 0, count: 0 };
      sums.set(id!, { ...sum, x: sum.x + at.x, y: sum.y + at.y, count: sum.count + 1 });
    });
    return [...sums.values()].map(({ id, title, x, y, count }) => ({
      id,
      title,
      x: x / count,
      y: y / count,
    }));
  }
}
