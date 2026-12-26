// Tab and Shift+Tab (#1971). Not `indentWithTab` of CodeMirror: its two spaces do not make `1. two` a
// sub-item of `1. one`, so a list item moves to the column where Markdown nests it.
import { getIndentUnit, indentString } from "@codemirror/language";
import { countColumn } from "@codemirror/state";
import type { ChangeSpec, EditorState, Line } from "@codemirror/state";
import type { Command } from "@codemirror/view";

import { inCode } from "./editor-extensions";

/** Block quote marks, indentation, then a list marker with its spaces when the line is an item. */
const LINE = /^((?:[ \t]{0,3}>[ \t]?)*)([ \t]*)(?:([-*+]|(\d{1,9})[.)])([ \t]+|$))?/;

interface Parts {
  line: Line;
  quote: string;
  indent: string;
  cols: number;
  /** Columns from the marker to the text of the item; 0 when the line is no list item. */
  width: number;
  number: string | undefined;
  blank: boolean;
}

function parse(state: EditorState, line: Line): Parts {
  const [all, quote = "", indent = "", marker, number, space = ""] = LINE.exec(line.text) ?? [""];
  const item = marker !== undefined && !inCode(state, line.from + quote.length + indent.length);
  return {
    line,
    quote,
    indent,
    cols: countColumn(indent, state.tabSize),
    // More than four spaces after the marker start a code block in the item: one of them counts.
    width: item ? marker.length + (space.length >= 1 && space.length <= 4 ? space.length : 1) : 0,
    number: item ? number : undefined,
    blank: all.length === line.text.length && marker === undefined,
  };
}

const depth = (quote: string) => quote.split(">").length - 1;

/** The nearest list item above `from`, in the same list and quote, that is indented at most `cols`. */
function itemAbove(state: EditorState, from: Parts, cols: number): Parts | undefined {
  for (let n = from.line.number - 1; n >= 1; n--) {
    const above = parse(state, state.doc.line(n));
    if (depth(above.quote) !== depth(from.quote)) return undefined;
    if (above.width && above.cols <= cols) return above;
    // A paragraph or heading at the margin ends the list.
    if (!above.width && !above.blank && above.cols === 0) return undefined;
  }
  return undefined;
}

/** How many columns one level is, seen from the first line that moves. */
function step(state: EditorState, base: Parts, outdent: boolean): number {
  if (!base.width) return getIndentUnit(state);
  if (outdent) {
    const parent = itemAbove(state, base, base.cols - 1);
    return parent ? base.cols - parent.cols : base.width;
  }
  const sibling = itemAbove(state, base, base.cols);
  return sibling?.cols === base.cols ? sibling.width : base.width;
}

/**
 * The lines of every selection, in blocks of adjacent lines: each block moves by a level of its own.
 * A line with several cursors is in once.
 */
function selectedBlocks(state: EditorState): Parts[][] {
  const numbers = new Set<number>();
  for (const { from, to, empty } of state.selection.ranges) {
    const first = state.doc.lineAt(from).number;
    const end = state.doc.lineAt(to);
    // A selection that ends at the start of a line does not take that line along.
    const last = !empty && to === end.from ? end.number - 1 : end.number;
    for (let n = first; n <= last; n++) numbers.add(n);
  }
  const blocks: Parts[][] = [];
  let previous = -1;
  for (const n of numbers) {
    if (n !== previous + 1) blocks.push([]);
    blocks.at(-1)!.push(parse(state, state.doc.line(n)));
    previous = n;
  }
  // Blank lines move only when there is nothing else.
  return numbers.size > 1 ? blocks.map((lines) => lines.filter((l) => !l.blank)) : blocks;
}

/** The changes that move the lines of one block by one level. */
function moveBlock(state: EditorState, lines: Parts[], outdent: boolean): ChangeSpec[] {
  const movable = outdent ? lines.filter((l) => l.cols > 0) : lines;
  const base = movable.find((l) => l.width) ?? movable[0];
  const changes: ChangeSpec[] = [];
  if (!base) return changes;
  const delta = step(state, base, outdent);
  for (const l of movable) {
    const cols = outdent ? Math.max(0, l.cols - delta) : l.cols + delta;
    const indent = indentString(state, cols);
    let keep = 0;
    while (keep < indent.length && indent[keep] === l.indent[keep]) keep++;
    const at = l.line.from + l.quote.length;
    changes.push({ from: at + keep, to: at + l.indent.length, insert: indent.slice(keep) });
  }
  // An ordered list that starts at another number cannot interrupt the text of its parent item:
  // the new sub-list starts at 1.
  if (!outdent && base.number !== undefined && base.number !== "1") {
    const cols = base.cols + delta;
    const above = itemAbove(state, base, cols);
    if (above?.cols !== cols || above.number === undefined) {
      const at = base.line.from + base.quote.length + base.indent.length;
      changes.push({ from: at, to: at + base.number.length, insert: "1" });
    }
  }
  return changes;
}

function move(outdent: boolean): Command {
  return (view) => {
    const { state } = view;
    if (state.readOnly) return false;
    const set = state.changes(
      selectedBlocks(state).flatMap((lines) => moveBlock(state, lines, outdent)),
    );
    // Handled even with nothing to move: the focus stays in the editor.
    if (!set.empty) {
      view.dispatch({
        changes: set,
        selection: state.selection.map(set, 1),
        scrollIntoView: true,
        userEvent: outdent ? "delete.dedent" : "input.indent",
      });
    }
    return true;
  };
}

export const indentLines: Command = move(false);
export const outdentLines: Command = move(true);
