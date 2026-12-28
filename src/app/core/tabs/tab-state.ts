import type { TabState } from "./layout";
import { TAB_VIEWS } from "./layout";
import { lineOf, type Tab } from "./tab";

/** What of a tab is stored with the layout of its vault. */
export function tabState(tab: Tab): TabState {
  const path = tab.doc.path();
  const { history, index } = tab.doc.historyState();
  const view = tab.view();
  const image = view === "image" ? tab.image() : null;
  if (image !== null) {
    return {
      view: "image",
      image,
      path: null,
      history: [],
      index: -1,
      editing: false,
      line: null,
      preview: false,
    };
  }
  return {
    // A compare view has no stored form: the tab comes back empty.
    view: TAB_VIEWS.find((v) => v === view) ?? null,
    path,
    history,
    index,
    editing: path !== null && tab.editor.editing(),
    line: lineOf(tab),
    preview: path !== null && view === null && !tab.pinned(),
  };
}
