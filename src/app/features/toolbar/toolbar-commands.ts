/** The commands of the "…" menu at the end of the toolbar: a separator stands between two groups. */
export const TOOLBAR_MENU: readonly (readonly string[])[] = [
  ["new-link", "new-base", "new-folder"],
  ["export-html", "export-pdf", "print"],
  ["note-history"],
  ["split-right"],
  ["extract-selection", "extract-heading", "merge-into"],
  ["reveal-active-note"],
  ["undo-vault-operation"],
];

/**
 * How many command buttons fit into `available` px, counted from the first of the list: a button that does not fit
 * takes all later ones with it into the "…" menu. A width includes the gap before the next control.
 */
export function visibleCount(available: number, widths: readonly number[]): number {
  let used = 0;
  let count = 0;
  for (const width of widths) {
    used += width;
    if (used > available) break;
    count++;
  }
  return count;
}
