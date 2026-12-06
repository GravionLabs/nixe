import { ChangeSet, type EditorState, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

import { textChange } from "../../features/editor/text-change";

/** A position as Obsidian names it: 0-based line and character. */
export interface EditorPosition {
  line: number;
  ch: number;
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

  replaceSelection(text: string): void {
    this.apply(this.state().replaceSelection(text));
  }

  replaceRange(text: string, from: EditorPosition, to: EditorPosition = from): void {
    const state = this.state();
    const start = this.offset(state, from);
    const end = this.offset(state, to);
    this.apply({ changes: { from: Math.min(start, end), to: Math.max(start, end), insert: text } });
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
