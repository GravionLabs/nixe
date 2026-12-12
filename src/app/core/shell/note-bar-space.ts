/**
 * The room the floating note bar of the mobile shell takes at the bottom of the note (#1404). The bar
 * writes it as a CSS variable on the root; the editor and the reading view add it to their bottom padding.
 */
export const NOTE_BAR_SPACE = "--nixe-note-bar-space";

/** The room in px, 0 without a note bar; for what cannot read the variable (CodeMirror). */
export function noteBarSpace(): number {
  return Number.parseFloat(document.documentElement.style.getPropertyValue(NOTE_BAR_SPACE)) || 0;
}
