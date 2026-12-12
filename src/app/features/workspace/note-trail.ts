import type { Signal } from "@angular/core";
import { effect, untracked } from "@angular/core";

import type { Tab, TabsService } from "../../core/tabs/tabs.service";

/**
 * The note history of the phone (#1409). Each tab has its own back and forward list, and a note may
 * open in another tab than the shown one (an edited note keeps its tab). Without a tab bar the user
 * cannot go back to that tab, so while `active` the list goes along: the tab that shows a note next
 * continues the list of the tab that showed one before, as long as that tab is still open.
 */
export function carryNoteTrail(tabs: TabsService, active: Signal<boolean>): void {
  let last: Tab | null = null;
  effect(() => {
    if (!active()) return;
    const tab = tabs.activeTab();
    // A tab without a note (a PDF, the settings, a new tab) leaves the list where it is.
    if (tab.view() !== null || tab.doc.loading()) return;
    const path = tab.doc.path();
    if (path === null) return;
    untracked(() => {
      const from = last;
      last = tab;
      if (from && from !== tab && tabs.panes().some((p) => p.tabs.includes(from)))
        append(from, tab);
    });
  });
}

/** `to` gets the back list of `from` before the note it shows. */
function append(from: Tab, to: Tab): void {
  const before = from.doc.historyState();
  const own = to.doc.historyState();
  const current = own.history[own.index];
  if (!current) return;
  const back = before.history.slice(0, before.index + 1);
  const left = back.at(-1);
  if (left?.path === current.path) back.pop();
  else if (left && from.scrollLine !== null)
    back[back.length - 1] = { ...left, line: from.scrollLine };
  to.doc.restoreHistory([...back, current], back.length);
}
