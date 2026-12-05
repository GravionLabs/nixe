import { Injectable, signal } from "@angular/core";

/** What the drawer of the phone layout (#152) shows: the navigation, or the search. */
export type DrawerSection = "navigation" | "search";

/** Width (CSS px) from the left edge in which a swipe to the right opens the drawer. */
export const DRAWER_EDGE = 32;
/** The distance (CSS px) a swipe must cover. */
export const DRAWER_SWIPE = 60;

export interface TouchPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * What a swipe from `start` to `end` does to the drawer: a swipe to the left closes an open one, a swipe to
 * the right that starts at the left edge opens a closed one. A mostly vertical move (scrolling) does nothing.
 */
export function swipeAction(
  start: TouchPoint,
  end: TouchPoint,
  open: boolean,
): "open" | "close" | null {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (Math.abs(dx) < DRAWER_SWIPE || Math.abs(dx) < 2 * Math.abs(dy)) return null;
  if (open) return dx < 0 ? "close" : null;
  return dx > 0 && start.x <= DRAWER_EDGE ? "open" : null;
}

/** The drawer of the phone layout: opened by the hamburger button or a swipe, closed after a note is chosen. */
@Injectable({ providedIn: "root" })
export class MobileDrawerService {
  readonly visible = signal(false);
  readonly section = signal<DrawerSection>("navigation");

  open(): void {
    this.section.set("navigation");
    this.visible.set(true);
  }

  close(): void {
    this.visible.set(false);
    this.section.set("navigation");
  }

  toggle(): void {
    if (this.visible()) this.close();
    else this.open();
  }

  showSearch(): void {
    this.section.set("search");
  }

  showNavigation(): void {
    this.section.set("navigation");
  }
}
