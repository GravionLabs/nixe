import {
  ChangeSet,
  EditorSelection,
  type EditorState,
  type TransactionSpec,
} from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

import { textChange } from "../../features/editor/text-change";

/** A position as Obsidian names it: 0-based line and character. */
export interface EditorPosition {
  line: number;
  ch: number;
}

/** One change of `Editor.transaction`: replaces `from` to `to` (default `from`) with `text`. */
export interface EditorChange {
  from: EditorPosition;
  to?: EditorPosition;
  text: string;
}

/** The argument of `Editor.transaction`; every position is relative to the text before it. */
export interface EditorTransaction {
  changes?: EditorChange[];
  selection?: { from: EditorPosition; to?: EditorPosition };
}

/** The part of Obsidian's `Editor` that Nixe maps. */
export interface ObsidianEditor {
  getValue(): string;
  setValue(text: string): void;
  getLine(line: number): string;
  lineCount(): number;
  getCursor(which?: "from" | "to" | "head" | "anchor"): EditorPosition;
  setCursor(pos: EditorPosition | number, ch?: number): void;
  getSelection(): string;
  replaceSelection(text: string): void;
  replaceRange(text: string, from: EditorPosition, to?: EditorPosition): void;
  getRange(from: EditorPosition, to: EditorPosition): string;
  lastLine(): number;
  transaction(tx: EditorTransaction, origin?: string): void;
}

/** The edits of one command, applied to a working copy until the command ends. */
interface Batch {
  state: EditorState;
  changes: ChangeSet;
}

/**
 * The `Editor` of Obsidian over the CodeMirror view of the open note. `run` collects what a plugin
 * command changes and applies it as one transaction: one undo step. Outside `run` (a timer of the
 * plugin) every call is a transaction of its own.
 */
export class EditorFacade implements ObsidianEditor {
  private batch: Batch | null = null;

  /** `view` answers the view of the open note; null when no editor shows it. */
  constructor(private readonly view: () => EditorView | null) {}

  /** True while an editor holds the open note. */
  active(): boolean {
    return this.view() !== null;
  }

  /** Runs `command` with this editor; null without an active editor, and `command` does not run. */
  run<T>(command: (editor: ObsidianEditor) => T): { value: T } | null {
    if (this.batch) return { value: command(this) };
    const view = this.view();
    if (!view) return null;
    const batch: Batch = { state: view.state, changes: ChangeSet.empty(view.state.doc.length) };
    this.batch = batch;
    try {
      return { value: command(this) };
    } finally {
      this.batch = null;
      const selectionMoved = !batch.state.selection.eq(view.state.selection);
      if (!batch.changes.empty || selectionMoved)
        view.dispatch({
          changes: batch.changes,
          selection: batch.state.selection,
          scrollIntoView: true,
          userEvent: "plugin",
        });
    }
  }

  getValue(): string {
    return this.state().doc.toString();
  }

  setValue(text: string): void {
    const change = textChange(this.getValue(), text);
    if (change) this.apply({ changes: change });
  }

  getLine(line: number): string {
    const { doc } = this.state();
    return line >= 0 && line < doc.lines ? doc.line(line + 1).text : "";
  }

  lineCount(): number {
    return this.state().doc.lines;
  }

  getCursor(which: "from" | "to" | "head" | "anchor" = "head"): EditorPosition {
    const state = this.state();
    return this.position(state, state.selection.main[which]);
  }

  setCursor(pos: EditorPosition | number, ch = 0): void {
    const state = this.state();
    const anchor = this.offset(state, typeof pos === "number" ? { line: pos, ch } : pos);
    this.apply({ selection: { anchor } });
  }

  getSelection(): string {
    const state = this.state();
    const { from, to } = state.selection.main;
    return state.sliceDoc(from, to);
  }

  /** Replaces the main selection, the one `getSelection` returns; the other cursors stay. */
  replaceSelection(text: string): void {
    const state = this.state();
    const { main, mainIndex, ranges } = state.selection;
    const changes = state.changes({ from: main.from, to: main.to, insert: state.toText(text) });
    const cursor = EditorSelection.cursor(changes.mapPos(main.to, 1));
    this.apply({
      changes,
      selection: EditorSelection.create(
        ranges.map((r, i) => (i === mainIndex ? cursor : r.map(changes))),
        mainIndex,
      ),
    });
  }

  replaceRange(text: string, from: EditorPosition, to: EditorPosition = from): void {
    const state = this.state();
    const start = this.offset(state, from);
    const end = this.offset(state, to);
    this.apply({ changes: { from: Math.min(start, end), to: Math.max(start, end), insert: text } });
  }

  getRange(from: EditorPosition, to: EditorPosition): string {
    const state = this.state();
    const start = this.offset(state, from);
    const end = this.offset(state, to);
    return state.sliceDoc(Math.min(start, end), Math.max(start, end));
  }

  lastLine(): number {
    return this.state().doc.lines - 1;
  }

  /** All changes apply at once: their positions are those of the text before the call. */
  transaction(tx: EditorTransaction, _origin?: string): void {
    const state = this.state();
    const changes = (tx.changes ?? []).map((change) => {
      const start = this.offset(state, change.from);
      const end = this.offset(state, change.to ?? change.from);
      return { from: Math.min(start, end), to: Math.max(start, end), insert: change.text };
    });
    const spec: TransactionSpec = { changes };
    if (tx.selection) {
      const mapper = state.changes(changes);
      const anchor = mapper.mapPos(this.offset(state, tx.selection.from), 1);
      const head = tx.selection.to ? mapper.mapPos(this.offset(state, tx.selection.to), 1) : anchor;
      spec.selection = { anchor, head };
    }
    this.apply(spec);
  }

  private state(): EditorState {
    if (this.batch) return this.batch.state;
    const view = this.view();
    if (!view) throw new Error("No editor is open");
    return view.state;
  }

  private apply(spec: TransactionSpec): void {
    if (!this.batch) {
      const view = this.view();
      if (!view) throw new Error("No editor is open");
      view.dispatch({ ...spec, userEvent: "plugin" });
      return;
    }
    const transaction = this.batch.state.update(spec);
    this.batch.changes = this.batch.changes.compose(transaction.changes);
    this.batch.state = transaction.state;
  }

  private position(state: EditorState, offset: number): EditorPosition {
    const line = state.doc.lineAt(offset);
    return { line: line.number - 1, ch: offset - line.from };
  }

  /** The offset of a position; one outside the note is moved to the nearest inside, as in Obsidian. */
  private offset(state: EditorState, pos: EditorPosition): number {
    const { doc } = state;
    const line = doc.line(Math.min(Math.max(Math.trunc(pos.line), 0), doc.lines - 1) + 1);
    return line.from + Math.min(Math.max(Math.trunc(pos.ch), 0), line.length);
  }
}
