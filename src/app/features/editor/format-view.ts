import { isolateHistory } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";

import { applyFormat, type FormatAction } from "../../core/editor/format-core";

/** Runs a formatting command on the main selection as one undo step and focuses the editor. */
export function formatView(view: EditorView, action: FormatAction): void {
  const { from, to, anchor, head } = view.state.selection.main;
  const { changes, selection } = applyFormat(view.state.doc.toString(), from, to, action);
  if (changes.length) {
    view.dispatch({
      changes,
      selection:
        anchor > head
          ? { anchor: selection.to, head: selection.from }
          : { anchor: selection.from, head: selection.to },
      scrollIntoView: true,
      userEvent: "input.format",
      annotations: isolateHistory.of("full"),
    });
  }
  view.focus();
}
