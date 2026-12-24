import type { EditorState } from "@codemirror/state";

import { headingLineAt } from "../../core/composer/composer-core";

/** The selected text with its UTF-16 offsets; null when nothing is selected. */
export function selectionOf(
  state: EditorState,
): { start: number; end: number; text: string } | null {
  const { from, to } = state.selection.main;
  return from === to ? null : { start: from, end: to, text: state.sliceDoc(from, to) };
}

/** 1-based line of the heading that holds the cursor; null before the first heading. */
export function headingLineOfCursor(state: EditorState): number | null {
  const line = state.doc.lineAt(state.selection.main.head).number;
  return headingLineAt(state.doc.toString(), line);
}
