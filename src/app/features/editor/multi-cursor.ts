import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, rectangularSelection } from "@codemirror/view";

/**
 * Several cursors: Alt+click adds one, Alt+Shift+drag selects a column, `Mod-d` of the search keymap
 * adds the next occurrence, Escape (`defaultKeymap`) goes back to one.
 */
export const severalCursors: Extension = [
  EditorState.allowMultipleSelections.of(true),
  EditorView.clickAddsSelectionRange.of((event) => event.altKey && !event.shiftKey),
  rectangularSelection({
    eventFilter: (event) => event.altKey && event.shiftKey && event.button === 0,
  }),
];
