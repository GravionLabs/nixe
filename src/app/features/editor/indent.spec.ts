// @vitest-environment jsdom
// The keys Tab and Shift+Tab of `editorBehavior`, pressed on an `EditorView`.
import { EditorState } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";

import { editorBehavior } from "./editor-extensions";
import { livePreview } from "./live-preview";

/** Each editor is destroyed after its test, so none outlives the file (#1556). */
const alive: EditorView[] = [];
function keep(view: EditorView): EditorView {
  alive.push(view);
  return view;
}
afterEach(() => {
  for (const view of alive.splice(0)) view.destroy();
});

describe("Tab and Shift+Tab (#1971)", () => {
  /** An editor with `|` in `text` as the cursor, or two of them around the selection. */
  function mount(text: string, readOnly = false, extra: Extension = []): EditorView {
    const [before = "", middle = "", after] = text.split("|");
    const parent = document.createElement("div");
    document.body.append(parent);
    return keep(
      new EditorView({
        parent,
        state: EditorState.create({
          doc: before + middle + (after ?? ""),
          selection: {
            anchor: before.length,
            head: after === undefined ? before.length : before.length + middle.length,
          },
          extensions: [
            editorBehavior({ onSave: () => {}, onBlur: () => {}, onLink: () => {} }),
            EditorState.readOnly.of(readOnly),
            extra,
          ],
        }),
      }),
    );
  }

  /** Presses a key; true when the editor took it, so the browser does not move the focus. */
  function press(
    view: EditorView,
    key: "Tab" | "Escape",
    shiftKey = false,
    target: Element = view.contentDOM,
  ): boolean {
    const event = new KeyboardEvent("keydown", {
      key,
      keyCode: key === "Tab" ? 9 : 27,
      shiftKey,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }

  function after(text: string, shift = false): string {
    const view = mount(text);
    expect(press(view, "Tab", shift)).toBe(true);
    return view.state.doc.toString();
  }

  it.each([
    ["a list item", "- one\n- two|", "- one\n  - two"],
    ["a task", "- [ ] one\n- [ ] two|", "- [ ] one\n  - [ ] two"],
    ["a numbered item, which starts its sub-list", "1. one\n2. two|", "1. one\n   1. two"],
    ["a two-digit item", "10. one\n11. two|", "10. one\n    1. two"],
    ["a sibling of a sub-list", "1. a\n   1. b\n2. c|", "1. a\n   1. b\n   2. c"],
    ["an item after a sub-item", "- a\n  - b\n- c|", "- a\n  - b\n  - c"],
    ["the first item", "- one|", "  - one"],
    ["an item in a quote", "> - one\n> - two|", "> - one\n>   - two"],
    ["a plain line", "text|", "  text"],
    ["an empty line", "|", "  "],
    ["a list-like line of code", "```\n- a\n1. b\n2. c|\n```", "```\n- a\n1. b\n  2. c\n```"],
  ])("indents %s", (_name, text, expected) => {
    expect(after(text)).toBe(expected);
  });

  it.each([
    ["a list item", "- one\n  - two|", "- one\n- two"],
    ["a task", "- [ ] one\n  - [ ] two|", "- [ ] one\n- [ ] two"],
    ["a numbered item", "1. one\n   1. two|", "1. one\n1. two"],
    ["an item by the indent of its parent", "- a\n    - b|", "- a\n- b"],
    ["an item without a parent", "  - a|", "- a"],
    ["an item indented with a tab", "- a\n\t- b|", "- a\n- b"],
    ["a plain line", "    text|", "  text"],
    ["a line at the margin, which stays", "- a|", "- a"],
  ])("outdents %s", (_name, text, expected) => {
    expect(after(text, true)).toBe(expected);
  });

  it("keeps the cursor in the text of the item", () => {
    const view = mount("- one\n- |two");
    press(view, "Tab");
    expect(view.state.selection.main.head).toBe(view.state.doc.toString().indexOf("two"));
  });

  it("moves all selected lines together and keeps their nesting", () => {
    const view = mount("- a\n- |b\n  - c\n\n- d|\n- e");
    press(view, "Tab");
    expect(view.state.doc.toString()).toBe("- a\n  - b\n    - c\n\n  - d\n- e");
    press(view, "Tab", true);
    expect(view.state.doc.toString()).toBe("- a\n- b\n  - c\n\n- d\n- e");
  });

  it("outdents the indented lines of a selection that starts at the margin", () => {
    expect(after("|- a\n  - b\n  - c|", true)).toBe("- a\n- b\n- c");
  });

  it("leaves the line alone at whose start the selection ends", () => {
    expect(after("|one\n|two")).toBe("  one\ntwo");
  });

  it("changes nothing in a read-only note", () => {
    const view = mount("- a\n- b|", true);
    expect(press(view, "Tab")).toBe(false);
    expect(view.state.doc.toString()).toBe("- a\n- b");
  });

  it.each([
    ["at a cursor", "- a\n- b|"],
    ["that collapses a selection", "- a\n- |b|"],
  ])("lets Tab leave the editor after an Escape %s", (_name, text) => {
    for (const shift of [false, true]) {
      const view = mount(text);
      press(view, "Escape");
      expect(press(view, "Tab", shift)).toBe(false);
      expect(view.state.doc.toString()).toBe("- a\n- b");
    }
  });

  it("lets Tab leave the editor after the Escape that closes the find bar from its field", () => {
    const view = mount("- a\n- b|");
    view.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", { key: "f", keyCode: 70, ctrlKey: true, cancelable: true }),
    );
    const field = view.dom.querySelector("input[name=search]");
    expect(field).not.toBeNull();
    press(view, "Escape", false, field!);
    expect(view.dom.querySelector(".cm-search")).toBeNull();
    expect(press(view, "Tab")).toBe(false);
    expect(view.state.doc.toString()).toBe("- a\n- b");
  });

  it.each([
    ["Tab", false],
    ["Shift+Tab", true],
  ])("leaves %s on a task checkbox of the live preview to the browser", (_name, shift) => {
    const text = "- one\n  - two|\n\npara\n\n- [ ] task";
    const view = mount(text, false, livePreview({ render: () => undefined }));
    const box = view.dom.querySelector<HTMLInputElement>(".cm-live-task")!;
    box.focus();
    expect(press(view, "Tab", shift, box)).toBe(false);
    expect(view.state.doc.toString()).toBe(text.replaceAll("|", ""));
  });

  it("takes Tab again after another key", () => {
    const view = mount("- a\n- b|");
    press(view, "Escape");
    view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "x", keyCode: 88 }));
    expect(press(view, "Tab")).toBe(true);
    expect(view.state.doc.toString()).toBe("- a\n  - b");
  });
});
