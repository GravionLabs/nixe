import { DestroyRef, Injectable, inject, signal } from "@angular/core";

import { detectPlatform } from "../appearance/appearance-core";

/** What takes text input, so what the on-screen keyboard can be open for. */
const EDITABLE = 'input, textarea, [contenteditable]:not([contenteditable="false"])';

/**
 * How much smaller than the window (CSS px) the visual viewport must be before the on-screen keyboard counts as
 * open: the address bar of a mobile browser and a zoom bar change it by less.
 */
export const KEYBOARD_THRESHOLD = 100;

/**
 * The on-screen keyboard (#1405), read from `window.visualViewport`: WKWebView ignores
 * `interactive-widget=resizes-content` and `env(keyboard-inset-height)`, so the visual viewport, which shrinks
 * by the keyboard while `innerHeight` keeps the layout height, is the only source on iOS. Without a visual
 * viewport the keyboard is never open.
 *
 * On Android the keyboard resizes the window instead (`MainActivity.kt` in the app, `resizes-content` in a
 * browser), so `innerHeight` shrinks with the visual viewport (#1532): there the keyboard is also open while a
 * text field has the focus and the viewport is lower than the highest one seen at this width.
 */
@Injectable({ providedIn: "root" })
export class KeyboardService {
  /** True while the keyboard covers the bottom of the window. */
  readonly open = signal(false);
  /** The height (CSS px) the keyboard covers at the bottom of the layout viewport, 0 when it is closed. */
  readonly inset = signal(0);

  private readonly resizes =
    typeof navigator !== "undefined" && detectPlatform(navigator.userAgent) === "android";
  /** The highest viewport seen per window width: the height without a keyboard. */
  private readonly fullHeights = new Map<number, number>();

  constructor() {
    const viewport = typeof window === "undefined" ? undefined : window.visualViewport;
    if (!viewport) return;
    const update = () => this.update(viewport);
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    inject(DestroyRef).onDestroy(() => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    });
    update();
  }

  private update(viewport: VisualViewport): void {
    const open =
      viewport.height < window.innerHeight - KEYBOARD_THRESHOLD || this.resized(viewport);
    this.open.set(open);
    // Scrolled by the focus of a field, the visual viewport starts below the top: the keyboard is what is left.
    const covered = window.innerHeight - viewport.height - viewport.offsetTop;
    this.inset.set(open ? Math.max(0, Math.round(covered)) : 0);
  }

  /** True when the keyboard made the Android window lower; a split screen without a focused field does not count. */
  private resized(viewport: VisualViewport): boolean {
    if (!this.resizes) return false;
    const width = window.innerWidth;
    const full = Math.max(this.fullHeights.get(width) ?? 0, viewport.height);
    this.fullHeights.set(width, full);
    return (
      viewport.height < full - KEYBOARD_THRESHOLD &&
      document.activeElement?.matches(EDITABLE) === true
    );
  }
}
