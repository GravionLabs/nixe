import { signal } from "@angular/core";

import { isMobileOs } from "../../core/appearance/appearance-core";

/** How long a finger rests on a row until its menu opens. */
export const LONG_PRESS_MS = 500;
/** A finger that moves farther than this scrolls or swipes. */
const SLOP_PX = 10;
/** How long after the lift of the finger its click or `contextmenu` can still arrive. */
const LATE_MS = 400;

/**
 * The long press of a finger on a tree row (#1668): WKWebView sends no `contextmenu` for it.
 * The `click` of the lift and a `contextmenu` the webview sends after all (Android) are swallowed on
 * the window, before the menu takes them for a click outside of it.
 */
export class LongPress<T> {
  /** A finger must not drag a row: the drag would take the long press. A mouse drags as before. */
  readonly draggable = signal(!isMobileOs());
  private stop: (() => void) | null = null;

  constructor(private readonly fire: (event: MouseEvent, item: T, row: Element) => void) {}

  /** Call for `pointerover` and `pointerdown`, so `draggable` is set before a drag can start. */
  pointer(event: PointerEvent): void {
    this.draggable.set(event.pointerType !== "touch");
  }

  press(event: PointerEvent, item: T): void {
    this.cancel();
    this.pointer(event);
    const row = event.currentTarget as Element;
    // A long press in the name field selects text.
    if (event.pointerType !== "touch" || !event.isPrimary) return;
    if ((event.target as Element).closest("input")) return;

    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    let fired = false;
    let timer = setTimeout(() => {
      fired = true;
      this.fire(event, item, row);
    }, LONG_PRESS_MS);
    const stop = (): void => {
      clearTimeout(timer);
      listeners.abort();
    };
    this.stop = stop;

    const lift = (): void => {
      clearTimeout(timer);
      if (fired) timer = setTimeout(stop, LATE_MS);
      else stop();
    };
    const move = (at: PointerEvent): void => {
      const far = Math.hypot(at.clientX - event.clientX, at.clientY - event.clientY) > SLOP_PX;
      if (!fired && far) stop();
    };
    const late = (at: Event): void => {
      // Before the timer: the webview opens the menu itself.
      if (!fired) return stop();
      at.preventDefault();
      at.stopImmediatePropagation();
    };
    window.addEventListener("pointermove", move, options);
    window.addEventListener("pointerup", lift, options);
    window.addEventListener("pointercancel", lift, options);
    window.addEventListener("click", late, options);
    window.addEventListener("contextmenu", late, options);
    // The next touch is a new gesture.
    window.addEventListener("pointerdown", stop, options);
  }

  /** Ends the running gesture. */
  cancel(): void {
    this.stop?.();
    this.stop = null;
  }
}
