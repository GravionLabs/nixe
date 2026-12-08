import { isolateHistory } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

import { activeFormats, applyFormat, type FormatAction } from "../../core/editor/format-core";
import { frontmatterEnd } from "../../core/fold/fold-core";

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

/**
 * The formats of the main selection. Only its lines are read, up to the blank lines around them, so a
 * long note is not scanned on every key. What the lines above mean comes from the frontmatter at the
 * start and from the syntax tree (a code block that opens before them).
 */
export function formatsAt(state: EditorState): Set<FormatAction> {
  const { doc } = state;
  const { from, to } = state.selection.main;
  let first = doc.lineAt(from);
  if (inFrontmatter(state, first.number)) return new Set();
  while (first.number > 1 && doc.line(first.number - 1).text.trim() !== "")
    first = doc.line(first.number - 1);
  let last = doc.lineAt(to);
  while (last.number < doc.lines && doc.line(last.number + 1).text.trim() !== "")
    last = doc.line(last.number + 1);

  let node: { name: string; from: number; parent: unknown } | null = syntaxTree(state).resolveInner(
    first.from,
    1,
  );
  while (node && node.name !== "FencedCode") node = node.parent as typeof node;
  // The opening line of a code block around the window; else an empty line, so that a `---` at the
  // start of the window is not read as frontmatter.
  let lead = "";
  if (node && node.from < first.from) lead = `${doc.lineAt(node.from).text}\n`;
  else if (first.number > 1) lead = "\n";
  const shift = lead.length - first.from;
  return activeFormats(lead + doc.sliceString(first.from, last.to), from + shift, to + shift);
}

/** Whether the 1-based line belongs to the frontmatter of the note. */
function inFrontmatter(state: EditorState, line: number): boolean {
  const { doc } = state;
  if (doc.line(1).text.trim() !== "---") return false;
  const head: string[] = [];
  for (let n = 1; n <= doc.lines; n++) {
    head.push(doc.line(n).text);
    if (n > 1 && /^(---|\.\.\.)\s*$/.test(doc.line(n).text)) break;
  }
  return line <= (frontmatterEnd(head) ?? 0);
}
