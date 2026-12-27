import { EditorView } from "@codemirror/view";

/** Keeps a cursor that is being typed at in sight after the room below the text changed. */
export function revealCursor(view: EditorView | undefined): void {
  if (!view) return;
  view.requestMeasure();
  // The new padding is in the DOM only after this change detection.
  requestAnimationFrame(() => {
    if (!view.hasFocus) return;
    view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head) });
  });
}
