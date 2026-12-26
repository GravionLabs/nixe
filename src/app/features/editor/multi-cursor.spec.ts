// @vitest-environment jsdom
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";

import { editorBehavior } from "./editor-extensions";

const alive: EditorView[] = [];
function keep(view: EditorView): EditorView {
  alive.push(view);
  return view;
}
afterEach(() => {
  for (const view of alive.splice(0)) view.destroy();
});

describe("several cursors", () => {
  function mount(doc: string, ranges: [number, number?][], onLink = vi.fn()) {
    const parent = document.createElement("div");
    document.body.append(parent);
    const view = keep(
      new EditorView({
        parent,
        state: EditorState.create({
          doc,
          extensions: editorBehavior({
            onSave: () => {},
            onBlur: () => {},
            onLink,
            opensOnPlainClick: () => true,
          }),
        }),
      }),
    );
    view.dispatch({
      selection: EditorSelection.create(
        ranges.map(([a, h = a]) => EditorSelection.range(a, h)),
        0,
      ),
    });
    return view;
  }
  const press = (view: EditorView, key: string, init: KeyboardEventInit = {}) =>
    view.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
    );
  const ranges = (view: EditorView) => view.state.selection.ranges.map((r) => [r.from, r.to]);
  const mouse = (init: MouseEventInit) => new MouseEvent("mousedown", { button: 0, ...init });

  it("adds a cursor on Alt+click and on no other click", () => {
    const view = mount("a", [[0]]);
    const adds = view.state.facet(EditorView.clickAddsSelectionRange)[0]!;
    expect(adds(mouse({ altKey: true }))).toBe(true);
    expect(adds(mouse({ ctrlKey: true }))).toBe(false);
    // With Shift the drag selects a column, which replaces what was selected.
    expect(adds(mouse({ altKey: true, shiftKey: true }))).toBe(false);
  });

  it("selects a rectangle on Alt+Shift+drag", () => {
    const view = mount("abcd\nefgh\nijkl", [[0]]);
    const styles = view.state.facet(EditorView.mouseSelectionStyle);
    const styleFor = (init: MouseEventInit) =>
      styles.map((make) => make(view, mouse(init))).find((s) => s !== null);
    expect(styleFor({ altKey: true })).toBeUndefined();
    // jsdom has no layout: the positions under the pointer are given.
    const at = vi.spyOn(view, "posAtCoords").mockImplementation(({ x }) => x);
    const style = styleFor({ altKey: true, shiftKey: true, clientX: 1 })!;
    const selection = style.get(mouse({ clientX: 13 }), false, false);
    expect(selection.ranges.map((r) => [r.from, r.to])).toEqual([
      [1, 3],
      [6, 8],
      [11, 13],
    ]);
    at.mockRestore();
  });

  it("types, deletes and pastes at every cursor, and one undo takes it back at all of them", () => {
    const view = mount("one\ntwo", [[3], [7]]);
    view.dispatch(view.state.replaceSelection("!"), { userEvent: "input.type" });
    expect(view.state.doc.toString()).toBe("one!\ntwo!");
    press(view, "Backspace");
    expect(view.state.doc.toString()).toBe("one\ntwo");
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: { getData: () => "?" } });
    view.contentDOM.dispatchEvent(paste);
    expect(view.state.doc.toString()).toBe("one?\ntwo?");
    press(view, "z", { ctrlKey: true, keyCode: 90 });
    expect(view.state.doc.toString()).toBe("one\ntwo");
  });

  it("goes back to one cursor on Escape", () => {
    const view = mount("one\ntwo", [[1], [5]]);
    expect(ranges(view)).toHaveLength(2);
    press(view, "Escape", { keyCode: 27 });
    expect(ranges(view)).toEqual([[1, 1]]);
  });

  it("adds the next occurrence of the selected text on Mod-d", () => {
    const view = mount("ab ab ab", [[0, 2]]);
    press(view, "d", { ctrlKey: true, keyCode: 68 });
    expect(ranges(view)).toEqual([
      [0, 2],
      [3, 5],
    ]);
    press(view, "d", { ctrlKey: true, keyCode: 68 });
    expect(ranges(view)).toHaveLength(3);
  });

  it("opens no link on a click with Alt", () => {
    const onLink = vi.fn();
    const view = mount("see [[Note]]", [[0]], onLink);
    const at = vi.spyOn(view, "posAtCoords").mockReturnValue(7);
    view.contentDOM.dispatchEvent(mouse({ altKey: true, bubbles: true, cancelable: true }));
    expect(onLink).not.toHaveBeenCalled();
    // Nor does the pointer show one.
    view.contentDOM.dispatchEvent(new MouseEvent("mousemove", { altKey: true, bubbles: true }));
    expect(view.contentDOM.style.cursor).toBe("");
    view.contentDOM.dispatchEvent(mouse({ bubbles: true, cancelable: true }));
    expect(onLink).toHaveBeenCalledOnce();
    at.mockRestore();
  });

  it("indents the line of every cursor, each block by its own level", () => {
    const view = mount("- a\n- b\ntext\n1. c\n1. d", [[6], [18]]);
    press(view, "Tab", { keyCode: 9 });
    expect(view.state.doc.toString()).toBe("- a\n  - b\ntext\n1. c\n   1. d");
  });
});
