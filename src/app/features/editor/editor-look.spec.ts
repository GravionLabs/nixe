// @vitest-environment jsdom
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";

import { editorTheme } from "./editor-extensions";
import { lineNumberGutter } from "./editor-look";
import { livePreview } from "./live-preview";

const alive: EditorView[] = [];
function keep(view: EditorView): EditorView {
  alive.push(view);
  return view;
}
afterEach(() => {
  for (const view of alive.splice(0)) view.destroy();
});

describe("line numbers (#1988)", () => {
  const note = [
    "---", // 1
    "title: x", // 2
    "---", // 3
    "text", // 4
    "",
    "| a | b |", // 6
    "| - | - |",
    "| 1 | 2 |",
    "",
    "```js", // 10
    "let a;",
    "```",
    "",
    "after", // 14
  ].join("\n");

  function numbers(doc: string, extensions: Extension[] = []): string[] {
    const view = keep(
      new EditorView({
        doc,
        extensions: [editorTheme(false, 100), lineNumberGutter(), ...extensions],
        parent: document.body,
      }),
    );
    // The first element is the hidden spacer that sets the width of the gutter.
    return [...view.dom.querySelectorAll<HTMLElement>(".cm-lineNumbers .cm-gutterElement")]
      .filter((el) => el.style.visibility !== "hidden")
      .map((el) => el.textContent ?? "");
  }

  const preview = (display: "visible" | "hidden") =>
    livePreview({
      render: () => undefined,
      propertiesDisplay: () => display,
      mountProperties: () => ({ update: () => undefined, destroy: () => undefined }),
    });
  const count = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => String(from + i));

  it("numbers every line in source mode, the frontmatter included", () => {
    expect(numbers(note)).toEqual(count(1, 14));
  });

  it("counts on after the blocks the live preview draws, which show their first line", () => {
    expect(numbers(note, [preview("visible")])).toEqual([
      "1",
      "4",
      "5",
      "6",
      "9",
      "10",
      "13",
      "14",
    ]);
  });

  it("counts hidden frontmatter and gives it no number", () => {
    expect(numbers(note, [preview("hidden")])).toEqual(["4", "5", "6", "9", "10", "13", "14"]);
  });

  it("numbers a line once when a warning stands above it", () => {
    expect(numbers("---\n: [\n---\ntext", [preview("visible")])).toEqual(count(1, 4));
  });

  it("gives drawn blocks no vertical margin, which the editor would not measure", () => {
    const view = keep(
      new EditorView({
        doc: `---\n: [\n---\n\n${note.slice(note.indexOf("text"))}`,
        extensions: [editorTheme(false, 100), preview("visible")],
        parent: document.body,
      }),
    );
    const blocks = view.contentDOM.querySelectorAll(":scope > :not(.cm-line)");
    expect(blocks.length).toBe(3);
    for (const block of blocks) {
      const style = getComputedStyle(block);
      expect([style.marginTop, style.marginBottom].filter((m) => parseFloat(m) > 0)).toEqual([]);
    }
  });
});
