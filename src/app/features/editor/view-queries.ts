import type { EditorState, TransactionSpec } from "@codemirror/state";

import { headingLineAt } from "../../core/composer/composer-core";
import { belowFrontmatter } from "../../core/editor/format-core";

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

/** The text the word count reads: the selected parts, else the whole note. */
export function countedText(state: EditorState): { text: string; selected: boolean } {
  const parts = state.selection.ranges.filter((r) => !r.empty);
  if (parts.length === 0) return { text: state.doc.toString(), selected: false };
  return { text: parts.map((r) => state.sliceDoc(r.from, r.to)).join("\n"), selected: true };
}

/**
 * Puts the embeds of attached files at every cursor, like a paste; with `skipFrontmatter` at the main
 * selection only, below the frontmatter when it starts there.
 */
export function embedSpec(
  state: EditorState,
  text: string,
  skipFrontmatter: boolean,
): TransactionSpec {
  if (!skipFrontmatter) return state.replaceSelection(text);
  const { from, to } = state.selection.main;
  const change = belowFrontmatter(state.doc.toString(), from, to, text);
  return { changes: change, selection: { anchor: change.from + change.insert.length } };
}
