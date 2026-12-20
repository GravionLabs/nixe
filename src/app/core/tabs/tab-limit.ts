import { MAX_TABS } from "./layout";
import type { Pane, Tab } from "./tab";

/**
 * When the tabs of a pane were last shown, for the tab limit (#1622). A tab that was never shown
 * (restored with a layout) counts as the oldest.
 */
export class ShownOrder {
  private readonly shownAt = new WeakMap<Tab, number>();
  private clock = 0;

  /** `tab` is shown now. */
  mark(tab: Tab): void {
    this.shownAt.set(tab, ++this.clock);
  }

  /**
   * The tab to close so that a new one fits into the full `pane`. Only the phone closes one (it shows
   * no tab bar): the least recently shown clean tab, pinned or not, never the shown one; the desktop,
   * or a phone pane without such a tab, fails with the limit as before.
   */
  victim(pane: Pane, phone: boolean): Tab {
    const candidates = phone ? pane.tabs.filter((t) => t.id !== pane.activeId && clean(t)) : [];
    if (candidates.length === 0)
      throw new Error($localize`:@@tabs.error.maxTabs:At most ${MAX_TABS}:max: tabs can be open.`);
    const at = (t: Tab) => this.shownAt.get(t) ?? 0;
    return candidates.reduce((oldest, t) => (at(t) < at(oldest) ? t : oldest));
  }
}

/**
 * A tab that holds nothing a close would lose: no unsaved text or YAML. The manifest form of a
 * profile tab keeps its edits in the view, out of reach here, so that tab never counts as clean.
 */
function clean(tab: Tab): boolean {
  return !tab.editor.unsaved() && tab.view() !== "profile";
}
