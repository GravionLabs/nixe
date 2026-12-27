import { EditorView, ViewPlugin } from "@codemirror/view";

import { detectPlatform } from "../../core/appearance/appearance-core";

/**
 * On Android the keyboard makes the window lower (#1532) and nothing scrolls the caret along: the editor
 * with the focus does.
 */
export const caretAboveKeyboard = ViewPlugin.define((view) => {
  if (detectPlatform(navigator.userAgent) !== "android") return {};
  let height = window.innerHeight;
  const onResize = () => {
    const lower = window.innerHeight < height;
    height = window.innerHeight;
    if (!lower || !view.hasFocus) return;
    view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head) });
  };
  window.addEventListener("resize", onResize);
  return { destroy: () => window.removeEventListener("resize", onResize) };
});

/**
 * Escape, then Tab leaves the editor. CodeMirror arms this only for an Escape no key binding takes; the one
 * that closes the completion or the find bar, or collapses a selection, has to count as well. The listener
 * is on the whole editor: the find bar is outside the text.
 */
export const escapeArmsTab = ViewPlugin.define((view) => {
  const onKeydown = (event: KeyboardEvent) => {
    if (event.key === "Escape") view.setTabFocusMode(2000);
  };
  view.dom.addEventListener("keydown", onKeydown, true);
  return { destroy: () => view.dom.removeEventListener("keydown", onKeydown, true) };
});
