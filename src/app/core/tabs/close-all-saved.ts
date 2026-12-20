import { BaseSourceService } from "../editor/base-source.service";
import type { Tab } from "./tab";
import type { TabsService } from "./tabs.service";

/** Writes what the tab holds unsaved: the text of its note editor, the YAML of its base. */
async function save(tab: Tab): Promise<void> {
  await tab.editor.settling;
  await tab.editor.handle?.flush();
  if (tab.view() === "base") await tab.injector.get(BaseSourceService).flush();
}

/** The tab still holds text that is not on disk: a failed write, or an open conflict. */
function unsaved(tab: Tab): boolean {
  if (tab.editor.unsaved() || tab.editor.handle?.dirty() === true) return true;
  return tab.view() === "base" && tab.injector.get(BaseSourceService).dirty();
}

/**
 * Closes one tab once its text is on disk (the close action of the tab overview, #1667). A tab
 * whose text cannot be written stays open: returns false then.
 */
export async function closeTabSaved(tabs: TabsService, paneId: number, tab: Tab): Promise<boolean> {
  await save(tab);
  if (unsaved(tab)) return false;
  tabs.closeTab(paneId, tab.id);
  return true;
}

/**
 * Closes every tab of every pane once its text is on disk (*Close all* of the tab overview of the
 * phone, #1667). A tab whose text cannot be written stays open, so nothing typed is lost; returns
 * how many stayed. With none left the last pane keeps one empty tab.
 */
export async function closeAllSaved(tabs: TabsService): Promise<number> {
  const all = () => tabs.panes().flatMap((pane) => [...pane.tabs]);
  await Promise.all(all().map(save));
  const kept = new Set(all().filter(unsaved));
  for (const pane of tabs.panes()) {
    if (kept.size === 0) tabs.closeAll(pane.id);
    else for (const tab of pane.tabs) if (!kept.has(tab)) tabs.closeTab(pane.id, tab.id);
  }
  return kept.size;
}
