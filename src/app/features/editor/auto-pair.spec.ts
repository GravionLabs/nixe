// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";

import { editorBehavior } from "./editor-extensions";

/** Each editor is destroyed after its test (#1556). */
const alive: EditorView[] = [];
function keep(view: EditorView): EditorView {
  alive.push(view);
  return view;
}
afterEach(() => {
  for (const view of alive.splice(0)) view.destroy();
});

describe("autoPair", () => {
  /** An editor of `doc`: `|` is the cursor, `<…>` a selection. */
  function editor(doc: string, enabled?: () => boolean): EditorView {
    const open = doc.indexOf("<");
    const anchor = open >= 0 ? open : doc.indexOf("|");
    const head = open >= 0 ? doc.indexOf(">") - 1 : anchor;
    const text = open >= 0 ? doc.replaceAll("<", "").replaceAll(">", "") : doc.replaceAll("|", "");
    return keep(
      new EditorView({
        parent: document.body,
        state: EditorState.create({
          doc: text,
          selection: { anchor, head },
          extensions: [
            editorBehavior({
              onSave: () => {},
              onBlur: () => {},
              onLink: () => {},
              autoPair: enabled,
            }),
          ],
        }),
      }),
    );
  }

  /** Types as the browser does: the input handlers first, else the plain insert. */
  function type(view: EditorView, text: string): void {
    for (const char of text) {
      const { from, to } = view.state.selection.main;
      const plain = () =>
        view.state.update(view.state.replaceSelection(char), { userEvent: "input.type" });
      const handled = view.state
        .facet(EditorView.inputHandler)
        .some((handler) => handler(view, from, to, char, plain));
      if (!handled) view.dispatch(plain());
    }
  }

  const backspace = (view: EditorView): void => {
    runScopeHandlers(view, new KeyboardEvent("keydown", { key: "Backspace" }), "editor");
  };

  /** The document in the notation of `editor`. */
  function shown(view: EditorView): string {
    const text = view.state.doc.toString();
    const { from, to } = view.state.selection.main;
    return from === to
      ? `${text.slice(0, from)}|${text.slice(from)}`
      : `${text.slice(0, from)}<${text.slice(from, to)}>${text.slice(to)}`;
  }

  const after = (doc: string, typed: string): string => {
    const view = editor(doc);
    type(view, typed);
    return shown(view);
  };

  const pairs = [
    ["(", ")"],
    ["[", "]"],
    ["{", "}"],
    ['"', '"'],
    ["`", "`"],
  ] as const;

  it.each(pairs)("pairs %s, moves past %s and removes the empty pair", (open, close) => {
    const view = editor("a |");
    type(view, open);
    expect(shown(view)).toBe(`a ${open}|${close}`);
    type(view, close);
    expect(shown(view)).toBe(`a ${open}${close}|`);
    view.dispatch({ selection: { anchor: 3 } });
    backspace(view);
    expect(shown(view)).toBe("a |");
  });

  it("removes an empty pair in a list item and a quote", () => {
    for (const start of ["- |", "> |", "- [ ] |"]) {
      const view = editor(start);
      type(view, "(");
      backspace(view);
      expect(shown(view)).toBe(start);
    }
  });

  it("does not pair in front of a word, nor a quote behind one", () => {
    expect(after("|word", "(")).toBe("(|word");
    expect(after("5|", '"')).toBe('5"|');
  });

  it.each([...pairs, ["*", "*"], ["_", "_"], ["=", "="], ["~", "~"], ["$", "$"]] as const)(
    "wraps a selection in %s and keeps it selected",
    (open, close) => {
      expect(after("a <word> b", open)).toBe(`a ${open}<word>${close} b`);
    },
  );

  it("wraps again, and over several lines", () => {
    expect(after("<word>", "==")).toBe("==<word>==");
    expect(after("<one\ntwo>", "*")).toBe("*<one\ntwo>*");
  });

  it("does not pair a mark without a selection, nor replace a selection otherwise", () => {
    for (const mark of ["*", "_", "=", "~", "$"]) expect(after("a |", mark)).toBe(`a ${mark}|`);
    expect(after("a <word> b", "x")).toBe("a x| b");
  });

  const code = [
    ["inline code", "`a | b`", "`a <word> b`"],
    ["a fenced block", "```\na |\n```", "```\na <word>\n```"],
    ["an unclosed block at its end", "```\na |", "```\na <word>"],
    ["an indented block", "text\n\n    a |", "text\n\n    a <word>"],
  ] as const;

  it.each(code)("pairs and wraps only brackets and quotes in %s", (_name, cursor, selected) => {
    for (const [open, close] of [
      ["(", ")"],
      ["[", "]"],
      ["{", "}"],
      ['"', '"'],
    ] as const) {
      expect(after(cursor, open)).toBe(cursor.replaceAll("|", `${open}|${close}`));
      expect(after(selected, open)).toBe(selected.replace("<word>", `${open}<word>${close}`));
    }
    for (const mark of ["`", "*", "_", "=", "~", "$"]) {
      expect(after(cursor, mark)).toBe(cursor.replaceAll("|", `${mark}|`));
      expect(after(selected, mark)).toBe(selected.replace("<word>", `${mark}|`));
    }
  });

  it("wraps a code span or block selected as a whole", () => {
    expect(after("a <`code`> b", "*")).toBe("a *<`code`>* b");
    expect(after("<```\ncode\n```>", "~")).toBe("~<```\ncode\n```>~");
  });

  it("moves past an inserted backtick although it stands in code by then", () => {
    expect(after("|", "`code`")).toBe("`code`|");
  });

  it("leaves the three backticks of a fence alone", () => {
    expect(after("|", "```")).toBe("```|");
    expect(after("  |", "```js")).toBe("  ```js|");
  });

  it("overrides the brackets of the JavaScript in an HTML script block", () => {
    const typedInScript = (char: string, on: boolean): string => {
      const view = editor("|", () => on);
      view.dispatch({
        changes: { from: 0, insert: "<script>\n\n</script>" },
        selection: { anchor: 9 },
      });
      type(view, char);
      return view.state.doc.line(2).text;
    };
    expect(typedInScript("(", false)).toBe("(");
    expect(typedInScript("(", true)).toBe("()");
    expect(typedInScript("'", true)).toBe("'");
  });

  it("does nothing while the setting is off, and follows it in the same editor", () => {
    let on = false;
    const view = editor("a |", () => on);
    type(view, "(");
    expect(shown(view)).toBe("a (|");
    view.dispatch({ changes: { from: 3, insert: ")" } });
    backspace(view);
    expect(shown(view)).toBe("a |)");
    view.dispatch({ selection: { anchor: 2, head: 3 } });
    type(view, "*");
    expect(shown(view)).toBe("a *|");
    on = true;
    type(view, "[");
    expect(shown(view)).toBe("a *[|]");
  });
});
