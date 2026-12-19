import { BaseSourceService } from "../editor/base-source.service";
import { remapPath } from "../workspace/file-ops";
import type { Tab } from "./tab";

/** True when `file` is `path` or lies below the folder `path`. */
function within(file: string | null, path: string): boolean {
  return file !== null && remapPath(file, path, "") !== file;
}

/**
 * Writes what the tabs of `path` or below it hold unsaved, before the file moves or goes: the typed
 * YAML of the base tabs (#969) and the text of the note editors in either pane (#1595), so no editor
 * writes it to the old path afterwards.
 */
export async function flushFileTabs(tabs: readonly Tab[], path: string): Promise<void> {
  for (const tab of tabs) {
    if (tab.view() === "base" && within(tab.base(), path))
      await tab.injector.get(BaseSourceService).flush();
    if (within(tab.doc.path(), path)) await tab.editor.handle?.flush();
  }
}

/**
 * The tabs of `from` (or below it) follow it to `to`: base and image tabs (#969), and the note and
 * the back/forward list of every tab (#1595). Returns the tabs whose note moved.
 */
export function relocateFileTabs(tabs: readonly Tab[], from: string, to: string): Tab[] {
  const moved: Tab[] = [];
  for (const tab of tabs) {
    if (tab.doc.relocate(from, to)) moved.push(tab);
    const image = tab.image();
    if (tab.view() === "image" && image) tab.image.set(remapPath(image, from, to));
    const file = tab.base();
    if (tab.view() !== "base" || !file || !within(file, from)) continue;
    const next = remapPath(file, from, to);
    // The YAML session of the tab writes to the new path from now on.
    tab.injector.get(BaseSourceService).relocate(next);
    tab.base.set(next);
  }
  return moved;
}

/** The note tabs of files that went to the trash show no note any more. Returns those tabs. */
export function closeFileTabs(tabs: readonly Tab[], paths: readonly string[]): Tab[] {
  const closed = tabs.filter((t) => paths.some((p) => within(t.doc.path(), p)));
  for (const tab of closed) {
    tab.editor.editing.set(false);
    tab.doc.close();
  }
  return closed;
}
