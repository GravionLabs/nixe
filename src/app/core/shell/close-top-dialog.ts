/** The open `hx-dialog`s and `hx-confirm-dialog` (not the drawers) and the diagram zoom of the viewer. */
const OPEN_DIALOG = ".hx-dialog-panel, .hx-confirm-panel, .diagram-dialog-backdrop.open";

/**
 * Presses *Escape* on the topmost open dialog, so each dialog closes as by its own rules: one that is busy
 * (`closeOnEscape` off) stays, one with unsaved input asks first. False when no dialog is open.
 */
export function closeTopDialog(): boolean {
  // The overlays are at the end of the body, in the order they opened.
  const top = Array.from(document.querySelectorAll(OPEN_DIALOG)).at(-1);
  if (!top) return false;
  top.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  return true;
}
