// Dragging a link card or table row onto a collection (#681), or a collection onto another one or
// the heading "Collections" (#1002). It is built on pointer events: with
// `dragDropEnabled` (the drop of files on the window) HTML5 drag and drop does not work on Windows.
import { signal } from "@angular/core";

import { isOutside } from "./collection-actions.service";

/** The pointer has to move this far before a press is a drag, in px. */
const THRESHOLD = 5;

/** The buttons of a card or row that are no handle of a drag. */
const NO_HANDLE = ".more, .badge, .mark";

export interface DraggedLink {
  /** The note, relative to the vault; of a collection, its path below the links folder. */
  path: string;
  title: string;
  /** The links the drag takes: more than one when it started on one of several selected links. */
  count: number;
  /** The pointer, for the label that follows it. */
  x: number;
  y: number;
}

/** The link of the card or table row an event started on; null elsewhere. */
function linkAt(target: EventTarget | null): { path: string; title: string } | null {
  if (!(target instanceof Element) || target.closest(NO_HANDLE)) return null;
  const found =
    target.closest("[data-link-path]") ?? target.closest("tr")?.querySelector("[data-link-path]");
  const path = found?.getAttribute("data-link-path");
  if (!path) return null;
  return { path, title: found!.getAttribute("data-link-title") ?? path };
}

/** The collection of the drop target at a point; `""` is the links folder, null no target. */
function targetAt(x: number, y: number): string | null {
  const element = document.elementFromPoint(x, y)?.closest("[data-drop-collection]");
  return element?.getAttribute("data-drop-collection") ?? null;
}

/** What a press can drag and where it can be dropped. */
export interface DragRules {
  source(target: EventTarget | null): { path: string; title: string } | null;
  /** The drop target at a point for the dragged `path`; `""` is the links folder, null none. */
  target(x: number, y: number, path: string): string | null;
}

const LINK_RULES: DragRules = { source: linkAt, target: targetAt };

/**
 * A collection row onto another one, or onto the heading "Collections" for the top level; itself
 * and its sub collections are no target. The Links entry of the pages takes links only.
 */
export const COLLECTION_RULES: DragRules = {
  source(target) {
    const row = target instanceof Element ? target.closest("[data-drag-collection]") : null;
    const path = row?.getAttribute("data-drag-collection");
    return path ? { path, title: path.slice(path.lastIndexOf("/") + 1) } : null;
  },
  target(x, y, path) {
    const element = document
      .elementFromPoint(x, y)
      ?.closest("[data-drag-collection], [data-drop-top]");
    if (!element) return null;
    const target = element.getAttribute("data-drag-collection") ?? "";
    return isOutside(path, target) ? target : null;
  },
};

export class LinkDrag {
  /** The link that is dragged; null while there is no drag. */
  readonly dragged = signal<DraggedLink | null>(null);
  /** The drop target under the pointer. */
  readonly over = signal<string | null>(null);
  private stop: (() => void) | null = null;

  /**
   * `drop` gets what the drag started on; `count` says how many links a drag from it takes, for
   * the label.
   */
  constructor(
    private readonly drop: (path: string, collection: string) => void,
    private readonly count: (path: string) => number = () => 1,
    private readonly rules: DragRules = LINK_RULES,
  ) {}

  /** A press on a card or row; it becomes a drag once the pointer moves. */
  press(event: PointerEvent): void {
    // A touch scrolls the list.
    if (event.button !== 0 || event.pointerType === "touch") return;
    const link = this.rules.source(event.target);
    if (!link) return;
    this.cancel();
    const count = this.count(link.path);
    const listeners = new AbortController();
    const { signal: until } = listeners;
    const move = (e: PointerEvent): void => {
      const far = Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) >= THRESHOLD;
      if (!this.dragged() && !far) return;
      // The pointer would select text on its way.
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      this.dragged.set({ ...link, count, x: e.clientX, y: e.clientY });
      this.over.set(this.rules.target(e.clientX, e.clientY, link.path));
    };
    const up = (e: PointerEvent): void => {
      const dragged = this.dragged() !== null;
      const target = dragged ? this.rules.target(e.clientX, e.clientY, link.path) : null;
      this.cancel();
      if (!dragged) return;
      this.swallowClick();
      if (target !== null) this.drop(link.path, target);
    };
    const key = (e: KeyboardEvent): void => {
      if (e.key === "Escape") this.cancel();
    };
    window.addEventListener("pointermove", move, { signal: until });
    window.addEventListener("pointerup", up, { signal: until });
    window.addEventListener("pointercancel", () => this.cancel(), { signal: until });
    window.addEventListener("keydown", key, { signal: until });
    this.stop = () => listeners.abort();
  }

  cancel(): void {
    this.stop?.();
    this.stop = null;
    this.dragged.set(null);
    this.over.set(null);
  }

  /** The release over the card it started on is a click: it must not open the note. */
  private swallowClick(): void {
    const swallow = (e: Event): void => {
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("click", swallow, { capture: true, once: true });
    // Without a click after this release the next one counts again.
    setTimeout(() => window.removeEventListener("click", swallow, { capture: true }));
  }
}
