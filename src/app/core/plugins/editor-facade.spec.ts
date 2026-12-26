// @vitest-environment jsdom
import { history, undo } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";

import { EditorFacade } from "./editor-facade";

describe("EditorFacade", () => {
  let view: EditorView | null = null;
  afterEach(() => view?.destroy());

  function open(doc: string, anchor = 0, head = anchor): EditorFacade {
    view = new EditorView({
      state: EditorState.create({ doc, selection: { anchor, head }, extensions: [history()] }),
    });
    const current = view;
    return new EditorFacade(() => (view === current ? current : null));
  }
  const text = () => view!.state.doc.toString();

  it("reads the text and the lines", () => {
    const editor = open("# One\n\ntext");
    expect(editor.getValue()).toBe("# One\n\ntext");
    expect(editor.lineCount()).toBe(3);
    expect(editor.getLine(0)).toBe("# One");
    expect(editor.getLine(2)).toBe("text");
    expect(editor.getLine(3)).toBe("");
    expect(editor.getLine(-1)).toBe("");
  });

  it("reads the cursor and the selection", () => {
    const editor = open("ab\ncde", 5, 1);
    expect(editor.getCursor()).toEqual({ line: 0, ch: 1 });
    expect(editor.getCursor("head")).toEqual({ line: 0, ch: 1 });
    expect(editor.getCursor("anchor")).toEqual({ line: 1, ch: 2 });
    expect(editor.getCursor("from")).toEqual({ line: 0, ch: 1 });
    expect(editor.getCursor("to")).toEqual({ line: 1, ch: 2 });
    expect(editor.getSelection()).toBe("b\ncd");
  });

  it("sets the cursor by position or by line and character, moved into the note", () => {
    const editor = open("ab\ncde");
    editor.setCursor({ line: 1, ch: 1 });
    expect(view!.state.selection.main.head).toBe(4);
    editor.setCursor(0, 1);
    expect(view!.state.selection.main.head).toBe(1);
    editor.setCursor({ line: 9, ch: 9 });
    expect(view!.state.selection.main.head).toBe(6);
    editor.setCursor({ line: -1, ch: -1 });
    expect(view!.state.selection.main.head).toBe(0);
  });

  it("replaces the selection and the range", () => {
    const editor = open("hello world", 6, 11);
    editor.replaceSelection("there");
    expect(text()).toBe("hello there");
    expect(editor.getCursor()).toEqual({ line: 0, ch: 11 });
    editor.replaceRange("HELLO", { line: 0, ch: 0 }, { line: 0, ch: 5 });
    expect(text()).toBe("HELLO there");
    editor.replaceRange("> ", { line: 0, ch: 0 });
    expect(text()).toBe("> HELLO there");
  });

  it("replaces the main selection only and keeps the other cursors", () => {
    view = new EditorView({
      state: EditorState.create({
        doc: "one two",
        selection: EditorSelection.create(
          [EditorSelection.range(0, 3), EditorSelection.range(4, 7)],
          1,
        ),
        extensions: [EditorState.allowMultipleSelections.of(true)],
      }),
    });
    const current = view;
    const editor = new EditorFacade(() => current);
    editor.replaceSelection(editor.getSelection().toUpperCase());
    expect(text()).toBe("one TWO");
    expect(view.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([
      [0, 3],
      [7, 7],
    ]);
  });

  it("reads a range and the last line", () => {
    const editor = open("# One\n\ntext");
    expect(editor.lastLine()).toBe(2);
    expect(editor.getRange({ line: 0, ch: 2 }, { line: 2, ch: 2 })).toBe("One\n\nte");
    expect(editor.getRange({ line: 2, ch: 2 }, { line: 0, ch: 2 })).toBe("One\n\nte");
    expect(editor.getRange({ line: 0, ch: 0 }, { line: 9, ch: 9 })).toBe("# One\n\ntext");
  });

  it("applies the changes of a transaction relative to the text before it", () => {
    const editor = open("aaa\nbbb\nccc");
    editor.transaction({
      changes: [
        { from: { line: 0, ch: 0 }, text: "1" },
        { from: { line: 1, ch: 0 }, to: { line: 1, ch: 3 }, text: "B" },
        { from: { line: 2, ch: 3 }, text: "!" },
      ],
      selection: { from: { line: 2, ch: 0 } },
    });
    expect(text()).toBe("1aaa\nB\nccc!");
    expect(editor.getCursor()).toEqual({ line: 2, ch: 0 });
    editor.transaction({ selection: { from: { line: 0, ch: 0 }, to: { line: 0, ch: 2 } } });
    expect(editor.getSelection()).toBe("1a");
  });

  it("makes a transaction in a run one undo step with the other edits", () => {
    const editor = open("a\nb");
    editor.run((e) => {
      e.replaceRange("x", { line: 0, ch: 0 });
      e.transaction({ changes: [{ from: { line: 1, ch: 0 }, text: "y" }] });
      expect(e.getRange({ line: 0, ch: 0 }, { line: 1, ch: 2 })).toBe("xa\nyb");
    });
    expect(text()).toBe("xa\nyb");
    undo(view!);
    expect(text()).toBe("a\nb");
  });

  it("sets the whole text", () => {
    const editor = open("a\nb\nc", 4);
    editor.setValue("a\nB\nc");
    expect(text()).toBe("a\nB\nc");
    expect(view!.state.selection.main.head).toBe(4);
  });

  it("makes the edits of a run one undo step", () => {
    const editor = open("# A\n\n# B");
    const result = editor.run((e) => {
      e.replaceRange("1. ", { line: 0, ch: 2 });
      e.replaceRange("2. ", { line: 2, ch: 2 });
      expect(e.getLine(2)).toBe("# 2. B");
      e.setCursor(0, 0);
      return "done";
    });
    expect(result).toEqual({ value: "done" });
    expect(text()).toBe("# 1. A\n\n# 2. B");
    expect(view!.state.selection.main.head).toBe(0);
    undo(view!);
    expect(text()).toBe("# A\n\n# B");
  });

  it("makes the calls outside a run steps of their own", () => {
    const editor = open("a b");
    editor.replaceRange("x", { line: 0, ch: 0 });
    editor.replaceRange("y", { line: 0, ch: 3 });
    expect(text()).toBe("xa yb");
    undo(view!);
    expect(text()).toBe("xa b");
  });

  it("applies what a run did before it threw, and rethrows", () => {
    const editor = open("a");
    expect(() =>
      editor.run((e) => {
        e.setValue("b");
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(text()).toBe("b");
  });

  it("leaves the editor alone when a run changes nothing", () => {
    const editor = open("a");
    const before = view!.state;
    editor.run((e) => e.getValue());
    expect(view!.state).toBe(before);
  });

  it("is inactive and runs nothing without a view", () => {
    const editor = new EditorFacade(() => null);
    expect(editor.active()).toBe(false);
    let ran = false;
    expect(editor.run(() => (ran = true))).toBeNull();
    expect(ran).toBe(false);
  });
});
