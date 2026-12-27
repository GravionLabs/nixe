import { signal } from "@angular/core";
import type { Signal } from "@angular/core";

import type { BaseResult } from "../../core/file/backend";
import type { BaseWriter } from "./base-writer";

/** Hides and moves the columns of the shown view (#1029), by its header menu or a dragged header. */
export class BaseColumnArrange {
  /** The column header the pointer is over while a header is dragged; null when none. */
  readonly dragOver = signal<number | null>(null);
  readonly dragFrom = signal<number | null>(null);
  private stopDrag: (() => void) | null = null;

  constructor(
    private readonly host: HTMLElement,
    /** Columns are hidden and moved where they are added: in the tab of a `.base` file, not in cards. */
    readonly allowed: Signal<boolean>,
    private readonly result: Signal<BaseResult | null>,
    private readonly active: Signal<number | null>,
    private readonly writer: BaseWriter,
  ) {}

  /**
   * Takes the shown column at `index` out of the `order` of the shown view. The entry is named by
   * the id of the column: `order` can hold entries the table does not show.
   */
  hide(index: number): void {
    const shown = this.result()?.columns ?? [];
    const column = shown[index]?.id;
    if (!this.allowed() || column === undefined || shown.length < 2) return;
    void this.writer.apply({ kind: "hideColumn", view: this.active() ?? 0, column });
  }

  /** Moves the shown column at `from` to the place of the shown column at `to` in `order`. */
  move(from: number, to: number): void {
    const shown = this.result()?.columns ?? [];
    const column = shown[from]?.id;
    const target = shown[to]?.id;
    if (!this.allowed() || from === to || column === undefined || target === undefined) return;
    void this.writer.apply({
      kind: "moveColumn",
      view: this.active() ?? 0,
      column,
      to: target,
    });
  }

  /**
   * A press on a column header becomes a drag once the pointer moves: pointer events, as the drag of
   * a link (HTML5 drag and drop does not work on Windows while the window takes dropped files). The
   * release over another header moves the column there; Escape ends the drag.
   */
  press(event: PointerEvent): void {
    if (!this.allowed() || event.button !== 0 || event.pointerType === "touch") return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest("button, a, input")) return;
    const headers = [...this.host.querySelectorAll<HTMLElement>("thead th")];
    const from = headers.findIndex((th) => th.contains(target));
    if (from < 0 || headers.length < 2) return;
    this.cancel();
    const listeners = new AbortController();
    const { signal: until } = listeners;
    const overAt = (x: number, y: number): number | null => {
      const th = document.elementFromPoint(x, y)?.closest("th");
      const at = th ? headers.indexOf(th) : -1;
      return at < 0 ? null : at;
    };
    const move = (e: PointerEvent): void => {
      const far = Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) >= 5;
      if (this.dragFrom() === null && !far) return;
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      this.dragFrom.set(from);
      this.dragOver.set(overAt(e.clientX, e.clientY));
    };
    const up = (e: PointerEvent): void => {
      const dragged = this.dragFrom() !== null;
      const to = dragged ? overAt(e.clientX, e.clientY) : null;
      this.cancel();
      if (!dragged) return;
      // The release is no click: it must not sort the column it started on.
      const swallow = (c: Event): void => {
        c.preventDefault();
        c.stopPropagation();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, { capture: true }));
      if (to !== null) this.move(from, to);
    };
    window.addEventListener("pointermove", move, { signal: until });
    window.addEventListener("pointerup", up, { signal: until });
    window.addEventListener("pointercancel", () => this.cancel(), { signal: until });
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape") this.cancel();
      },
      { signal: until },
    );
    this.stopDrag = () => listeners.abort();
  }

  cancel(): void {
    this.stopDrag?.();
    this.stopDrag = null;
    this.dragFrom.set(null);
    this.dragOver.set(null);
  }
}
