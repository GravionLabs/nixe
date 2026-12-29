import { signal } from "@angular/core";

/** The pointer has to move this far before a press is a drag, in px. */
const THRESHOLD = 5;
/** So near to the left or right edge of the board, in px, a dragged card scrolls it. */
const EDGE = 48;
/** How far it scrolls per frame, in px. */
const STEP = 12;

export interface DraggedCard {
  path: string;
  title: string;
  /** The pointer, for the label that follows it. */
  x: number;
  y: number;
}

/** What finds the column of an element: its key, which stays when its place changes. */
const COLUMN = "[data-column]";

/** Keeps the click of a release from opening the note below the pointer. */
function swallowClick(): void {
  const swallow = (e: Event): void => {
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  // Without a click after this release the next one counts again.
  setTimeout(() => window.removeEventListener("click", swallow, { capture: true }));
}

/**
 * Drags a card of the board onto another column. Built on pointer events: HTML5 drag and drop does
 * not work on Windows while the window takes dropped files. It writes nothing: `drop` gets the card
 * and the column.
 */
export class BaseCardDrag {
  /** The card that is dragged; null while there is no drag. */
  readonly dragged = signal<DraggedCard | null>(null);
  /** The other column below the pointer. */
  readonly over = signal<string | null>(null);
  private stop: (() => void) | null = null;

  constructor(
    /** The element that scrolls sideways and holds the columns (`data-column`). */
    private readonly board: () => HTMLElement | null,
    /** The column a card is in now, as `data-column` names it: a new result may move it. */
    private readonly columnOf: (path: string) => string | null,
    private readonly drop: (path: string, column: string) => void,
  ) {}

  /** A press on a card; it becomes a drag once the pointer moves. */
  press(event: PointerEvent, card: { path: string; title: string }): void {
    // A touch scrolls the board; with Ctrl a press opens the menu on a Mac.
    if (event.button !== 0 || event.ctrlKey || event.pointerType === "touch") return;
    if (event.target instanceof Element && event.target.closest(".card-menu")) return;
    this.cancel();
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    const mine = (e: PointerEvent): boolean => e.pointerId === event.pointerId;
    let frame = 0;
    /** Scrolls while the pointer rests near an edge; the column below it changes with that. */
    const scroll = (): void => {
      const board = this.board();
      const at = this.dragged();
      if (!board || !at) return;
      const { left, right } = board.getBoundingClientRect();
      if (at.x < left + EDGE) board.scrollLeft -= STEP;
      else if (at.x > right - EDGE) board.scrollLeft += STEP;
      this.over.set(this.columnAt(at.x, at.y, at.path));
      frame = requestAnimationFrame(scroll);
    };
    const move = (e: PointerEvent): void => {
      if (!mine(e)) return;
      const far = Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) >= THRESHOLD;
      const started = this.dragged() !== null;
      if (!started && !far) return;
      // The pointer would select text on its way.
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      const { path, title } = card;
      this.dragged.set({ path, title, x: e.clientX, y: e.clientY });
      this.over.set(this.columnAt(e.clientX, e.clientY, card.path));
      if (!started) frame = requestAnimationFrame(scroll);
    };
    const up = (e: PointerEvent): void => {
      if (!mine(e)) return;
      const dragged = this.dragged() !== null;
      const column = dragged ? this.columnAt(e.clientX, e.clientY, card.path) : null;
      this.cancel();
      if (!dragged) return;
      swallowClick();
      if (column !== null) this.drop(card.path, column);
    };
    const key = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      if (this.dragged()) {
        // Escape ends the drag only, and the release that follows is still no click.
        e.preventDefault();
        e.stopPropagation();
        const released = new AbortController();
        const release = (after: PointerEvent): void => {
          if (!mine(after)) return;
          released.abort();
          if (after.type === "pointerup") swallowClick();
        };
        window.addEventListener("pointerup", release, { signal: released.signal });
        window.addEventListener("pointercancel", release, { signal: released.signal });
      }
      this.cancel();
    };
    window.addEventListener("pointermove", move, options);
    window.addEventListener("pointerup", up, options);
    window.addEventListener("pointercancel", (e) => mine(e) && this.cancel(), options);
    window.addEventListener("keydown", key, { ...options, capture: true });
    // An image or a link of the card would start a drag of the browser, which ends this one.
    window.addEventListener("dragstart", (e) => e.preventDefault(), options);
    this.stop = () => {
      listeners.abort();
      cancelAnimationFrame(frame);
    };
  }

  cancel(): void {
    this.stop?.();
    this.stop = null;
    this.dragged.set(null);
    this.over.set(null);
  }

  /** The column at a point; null outside of the columns and on the one the card is in. */
  private columnAt(x: number, y: number, path: string): string | null {
    const element = document.elementFromPoint(x, y)?.closest(COLUMN);
    if (!element || !this.board()?.contains(element)) return null;
    const column = element.getAttribute("data-column");
    return column === this.columnOf(path) ? null : column;
  }
}
