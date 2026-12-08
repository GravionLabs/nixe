/** Width rules of the right panel and of the table of contents of a book. No Angular, no DOM. */

export const DEFAULT_PANEL_WIDTH = 280;
export const MIN_PANEL_WIDTH = 180;
export const MAX_PANEL_WIDTH = 640;
/** The note keeps at least this much room. */
export const MIN_NOTE_WIDTH = 320;
/** The right rail (small activity bar of the shell) and its gap. */
export const RAIL_WIDTH = 40;
/** Activity bar, rail, frame gaps and borders around the note and the panels. */
export const SHELL_CHROME = 72 + RAIL_WIDTH;
/** Window width an overlaying panel leaves free: the rail and a strip of the window beside it. */
export const OVERLAY_MARGIN = 48 + RAIL_WIDTH;

/** Pixels the window leaves for the panel when the note keeps `MIN_NOTE_WIDTH`. */
function room(windowWidth: number, sidebarWidth: number): number {
  return windowWidth - sidebarWidth - SHELL_CHROME - MIN_NOTE_WIDTH;
}

/**
 * The widest the panel may be: without squeezing the note under `MIN_NOTE_WIDTH`, or, where the
 * panel overlays the note, whatever fits into the window.
 */
export function maxPanelWidth(windowWidth: number, sidebarWidth: number): number {
  if (overlaysNote(windowWidth, sidebarWidth))
    return Math.max(0, Math.min(MAX_PANEL_WIDTH, windowWidth - OVERLAY_MARGIN));
  return Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, room(windowWidth, sidebarWidth)));
}

export function clampPanelWidth(width: number, windowWidth: number, sidebarWidth: number): number {
  const max = maxPanelWidth(windowWidth, sidebarWidth);
  return Math.round(Math.min(max, Math.max(Math.min(MIN_PANEL_WIDTH, max), width)));
}

/** True when the window is too narrow to show the panel next to a note of `MIN_NOTE_WIDTH`: the panel then overlays it. */
export function overlaysNote(windowWidth: number, sidebarWidth: number): boolean {
  return room(windowWidth, sidebarWidth) < MIN_PANEL_WIDTH;
}

/** Where a panel lies of its resize edge: it grows away from that side of the window. */
export type PanelSide = "left" | "right";

/** Reads a stored width defensively. */
export function sanitizePanelWidth(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(MAX_PANEL_WIDTH, Math.max(MIN_PANEL_WIDTH, Math.round(value)))
    : DEFAULT_PANEL_WIDTH;
}

export const DEFAULT_TOC_WIDTH = 220;
export const MIN_TOC_WIDTH = 140;
export const MAX_TOC_WIDTH = 480;
/** The book keeps at least this much room next to its table of contents. */
export const MIN_BOOK_WIDTH = 240;

/**
 * The widest the table of contents may be in a reader of `readerWidth`: the book keeps
 * `MIN_BOOK_WIDTH`. A width of 0 is a reader that is not laid out yet and limits nothing.
 */
export function maxTocWidth(readerWidth: number): number {
  if (readerWidth <= 0) return MAX_TOC_WIDTH;
  return Math.max(MIN_TOC_WIDTH, Math.min(MAX_TOC_WIDTH, readerWidth - MIN_BOOK_WIDTH));
}

export function clampTocWidth(width: number, readerWidth: number): number {
  return Math.round(Math.min(maxTocWidth(readerWidth), Math.max(MIN_TOC_WIDTH, width)));
}

/** Reads a stored width of the table of contents defensively. */
export function sanitizeTocWidth(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? clampTocWidth(value, 0)
    : DEFAULT_TOC_WIDTH;
}
