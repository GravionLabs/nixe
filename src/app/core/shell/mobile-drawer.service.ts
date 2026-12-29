import { Injectable, signal } from "@angular/core";

/** The sections of the drawer of the phone layout (#152, #1407, #1624, #2107), named like the views of the sidebar. */
export const DRAWER_SECTIONS = [
  "files",
  "search",
  "bookmarks",
  "tasks",
  "tags",
  "bases",
  "git",
  "history",
] as const;

/** The section the drawer shows: one at a time. */
export type DrawerSection = (typeof DRAWER_SECTIONS)[number];

export function isDrawerSection(id: unknown): id is DrawerSection {
  return (DRAWER_SECTIONS as readonly unknown[]).includes(id);
}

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

/**
 * The drawer of the phone layout: opened by the hamburger button or a swipe, closed after a note is chosen. The
 * section stays for the next time it opens, like the view of the note sheet.
 */
@Injectable({ providedIn: "root" })
export class MobileDrawerService {
  readonly visible = signal(false);
  readonly section = signal<DrawerSection>("files");
  /** The list of vaults under the vault at the top is unfolded; it folds again when the drawer closes. */
  readonly vaultsOpen = signal(false);

  open(): void {
    this.visible.set(true);
  }

  close(): void {
    this.visible.set(false);
    this.vaultsOpen.set(false);
  }

  toggle(): void {
    if (this.visible()) this.close();
    else this.open();
  }
}
