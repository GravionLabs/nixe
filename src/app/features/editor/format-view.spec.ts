// @vitest-environment jsdom
import { history, undo } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";

import { formatView, formatsAt } from "./format-view";

describe("formatView", () => {
  let view: EditorView;
  const open = (doc: string, anchor: number, head = anchor) => {
    view = new EditorView({
      state: EditorState.create({ doc, selection: { anchor, head }, extensions: [history()] }),
      parent: document.body,
    });
  };
  const selected = () =>
    view.state.sliceDoc(...[view.state.selection.main].flatMap((r) => [r.from, r.to]));

  afterEach(() => view.destroy());

  it("changes several lines as one undo step, keeps the selection and focuses the editor", () => {
    open("one\ntwo", 7, 0);
    formatView(view, "task");
    expect(view.state.doc.toString()).toBe("- [ ] one\n- [ ] two");
    expect(selected()).toBe("one\n- [ ] two");
    // A backward selection stays backward.
    expect(view.state.selection.main.anchor).toBeGreaterThan(view.state.selection.main.head);
    expect(view.hasFocus).toBe(true);
    undo(view);
    expect(view.state.doc.toString()).toBe("one\ntwo");
  });

  it("makes each command its own undo step", () => {
    open("word", 0, 4);
    formatView(view, "bold");
    formatView(view, "italic");
    expect(view.state.doc.toString()).toBe("***word***");
    undo(view);
    expect(view.state.doc.toString()).toBe("**word**");
  });

  it("leaves the frontmatter alone", () => {
    open("---\na: 1\n---\n", 5);
    formatView(view, "quote");
    expect(view.state.doc.toString()).toBe("---\na: 1\n---\n");
  });

  it("inserts a construct as one undo step", () => {
    open("text", 4);
    formatView(view, "table");
    expect(view.state.doc.toString()).toBe("text\n\n|  |  |\n| --- | --- |\n|  |  |");
    undo(view);
    expect(view.state.doc.toString()).toBe("text");
  });
});

describe("formatsAt", () => {
  const at = (marked: string) => {
    const from = marked.indexOf("|");
    const doc = marked.replace("|", "");
    const state = EditorState.create({
      doc,
      selection: { anchor: from },
      extensions: [markdown()],
    });
    return [...formatsAt(state)].sort();
  };

  it("reads the formats at the cursor", () => {
    expect(at("intro\n\n## **bo|ld**")).toEqual(["bold", "heading-2"]);
    expect(at("- [ ] ta|sk\n\ntext")).toEqual(["task"]);
    expect(at("> quo|te")).toEqual(["quote"]);
    expect(at("pl|ain")).toEqual([]);
  });

  it("pairs emphasis marks across the lines of a paragraph", () => {
    expect(at("a\n\n**one\ntw|o\nthree**")).toEqual(["bold"]);
  });

  it("shows nothing in the frontmatter", () => {
    expect(at("---\n- a|\n---\ntext")).toEqual([]);
  });

  it("does not take a thematic break for frontmatter", () => {
    expect(at("text\n\n---\n- it|em\n---")).toEqual(["bullet-list"]);
  });

  it("knows that a code block opened above the blank line", () => {
    expect(at("```\ncode\n\n**no|t bold**\n```")).toEqual([]);
  });
});

describe("formatView with several selections", () => {
  let view: EditorView;
  const open = (doc: string, ...ranges: [number, number?][]) => {
    view = new EditorView({
      state: EditorState.create({
        doc,
        selection: EditorSelection.create(
          ranges.map(([a, h = a]) => EditorSelection.range(a, h)),
          ranges.length - 1,
        ),
        extensions: [history(), markdown(), EditorState.allowMultipleSelections.of(true)],
      }),
      parent: document.body,
    });
  };

  afterEach(() => view.destroy());

  it("formats every selection, keeps them and their direction, as one undo step", () => {
    open("one two", [3, 0], [4, 7]);
    formatView(view, "bold");
    expect(view.state.doc.toString()).toBe("**one** **two**");
    expect(view.state.selection.ranges.map((r) => [r.anchor, r.head])).toEqual([
      [5, 2],
      [10, 13],
    ]);
    expect(view.state.selection.mainIndex).toBe(1);
    undo(view);
    expect(view.state.doc.toString()).toBe("one two");
  });

  it("changes nothing for a table", () => {
    open("one\ntwo", [0], [4]);
    formatView(view, "table");
    expect(view.state.doc.toString()).toBe("one\ntwo");
    expect(view.state.selection.ranges).toHaveLength(2);
  });

  it("reads the formats all selections have", () => {
    open("- [ ] a\n\n- [ ] b\n\nc", [7], [16]);
    expect([...formatsAt(view.state)]).toEqual(["task"]);
    view.dispatch({ selection: view.state.selection.addRange(EditorSelection.cursor(19)) });
    expect([...formatsAt(view.state)]).toEqual([]);
  });

  it("ignores a selection in the frontmatter for the formats", () => {
    open("---\na: 1\n---\n> q", [5], [15]);
    expect([...formatsAt(view.state)]).toEqual(["quote"]);
  });
});
