import { isolateHistory } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import { EditorSelection, type EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

import { activeFormats, applyFormats, type FormatAction } from "../../core/editor/format-core";
import { frontmatterEnd } from "../../core/fold/fold-core";

/**
 * Runs a formatting command on every selection as one undo step and focuses the editor. A command
 * that needs one selection does nothing with several.
 */
export function formatView(view: EditorView, action: FormatAction): void {
  const { ranges, mainIndex } = view.state.selection;
  const { changes, selections } = applyFormats(view.state.doc.toString(), ranges, action);
  if (changes.length) {
    view.dispatch({
      changes,
      selection: EditorSelection.create(
        selections.map(({ from, to }, i) => {
          const backward = ranges[i] && ranges[i].anchor > ranges[i].head;
          return backward ? EditorSelection.range(to, from) : EditorSelection.range(from, to);
        }),
        Math.min(mainIndex, selections.length - 1),
      ),
      scrollIntoView: true,
      userEvent: "input.format",
      annotations: isolateHistory.of("full"),
    });
  }
  view.focus();
}

/** The lines around a selection that say what format it has, up to the blank lines. */
function blockAround(state: EditorState, from: number, to: number): { from: number; to: number } {
  const { doc } = state;
  let first = doc.lineAt(from);
  while (first.number > 1 && doc.line(first.number - 1).text.trim() !== "")
    first = doc.line(first.number - 1);
  let last = doc.lineAt(to);
  while (last.number < doc.lines && doc.line(last.number + 1).text.trim() !== "")
    last = doc.line(last.number + 1);
  return { from: first.from, to: last.to };
}

/** The formats of the selections of one block: those `text.slice(from, to)` of the note holds. */
function formatsIn(
  state: EditorState,
  block: { from: number; to: number },
  ranges: readonly { from: number; to: number }[],
): Set<FormatAction> {
  const { doc } = state;
  let node: { name: string; from: number; parent: unknown } | null = syntaxTree(state).resolveInner(
    block.from,
    1,
  );
  while (node && node.name !== "FencedCode") node = node.parent as typeof node;
  // The opening line of a code block around the window; else an empty line, so that a `---` at the
  // start of the window is not read as frontmatter.
  let lead = "";
  if (node && node.from < block.from) lead = `${doc.lineAt(node.from).text}\n`;
  else if (block.from > 0) lead = "\n";
  const shift = lead.length - block.from;
  return activeFormats(
    lead + doc.sliceString(block.from, block.to),
    ranges.map(({ from, to }) => ({ from: from + shift, to: to + shift })),
  );
}

/**
 * The formats every selection has. Only their lines are read, up to the blank lines around them, so a
 * long note is not scanned on every key. What the lines above mean comes from the frontmatter at the
 * start and from the syntax tree (a code block that opens before them). Selections in the frontmatter
 * do not count: no command changes it.
 */
export function formatsAt(state: EditorState): Set<FormatAction> {
  // Selections of one block are read together.
  const groups: { block: { from: number; to: number }; ranges: { from: number; to: number }[] }[] =
    [];
  for (const { from, to } of state.selection.ranges) {
    if (inFrontmatter(state, state.doc.lineAt(from).number)) continue;
    const last = groups.at(-1);
    if (last && from >= last.block.from && to <= last.block.to) last.ranges.push({ from, to });
    else groups.push({ block: blockAround(state, from, to), ranges: [{ from, to }] });
  }
  let active: ReadonlySet<FormatAction> | undefined;
  for (const { block, ranges } of groups) {
    const found: ReadonlySet<FormatAction> = formatsIn(state, block, ranges);
    active = new Set([...(active ?? found)].filter((f: FormatAction) => found.has(f)));
    if (active.size === 0) break;
  }
  return new Set(active);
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
