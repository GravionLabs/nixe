import type { UndoNotice } from "./vault-undo.service";

/**
 * The toast of a notice that offers Undo or has to stay; null for one that a plain toast or an error
 * shows. `undo` is what Undo does when the notice names nothing of its own.
 */
export function undoToast(notice: UndoNotice, undo: () => unknown) {
  if (notice.error || !(notice.undo || notice.sticky)) return null;
  const run = notice.run ?? undo;
  return {
    severity: notice.sticky ? ("warn" as const) : ("info" as const),
    summary: notice.text,
    ...(notice.sticky ? { sticky: true } : { life: 8000 }),
    ...(notice.undo && { action: { label: $localize`:@@app.undo:Undo`, run: () => void run() } }),
  };
}
