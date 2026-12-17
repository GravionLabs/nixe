// @vitest-environment jsdom
import { cursorCharRight } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createMarkdownRenderer } from "../../core/markdown/markdown-renderer";
import { livePreview } from "./live-preview";

let view: EditorView | undefined;

describe("livePreview code blocks", () => {
  const CODE = "intro\n\n```ts\nconst a = 1;\nconst b = 2;\n```\n\noutro";
  const md = createMarkdownRenderer({ math: false });

  function mountCode(doc = CODE, handledByPlugin?: (language: string) => boolean) {
    const parent = document.body.appendChild(document.createElement("div"));
    const changes: string[] = [];
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc,
        selection: { anchor: 0 },
        extensions: [
          livePreview({
            render: (el, source) => {
              el.innerHTML = md.render(source);
            },
            handledByPlugin,
          }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) changes.push(u.state.doc.toString());
          }),
        ],
      }),
    });
    return { v: view, changes };
  }

  const widget = (v: EditorView) => v.dom.querySelector<HTMLElement>(".cm-live-code-block");

  const press = (target: Element) => {
    target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  };

  afterEach(() => {
    view?.destroy();
    view = undefined;
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, "caretPositionFromPoint");
  });

  it("draws the block like the reading view, without its fences", () => {
    const { v } = mountCode();
    const block = widget(v)!.querySelector(".code-block")!;
    expect(block.querySelector("pre > code.language-ts .hljs-keyword")?.textContent).toBe("const");
    expect(block.querySelector(".code-lang")?.textContent).toBe("ts");
    expect(block.querySelector("button.code-copy")?.textContent).toBe("Copy");
    expect(v.dom.textContent).not.toContain("```");
  });

  it("shows the source while a selection is on the block, its ends included", () => {
    const { v, changes } = mountCode();
    for (const anchor of [CODE.indexOf("```ts"), CODE.lastIndexOf("```") + 3]) {
      v.dispatch({ selection: { anchor } });
      expect(widget(v)).toBeNull();
      expect(v.dom.textContent).toContain("```ts");
      v.dispatch({ selection: { anchor: 0 } });
      expect(widget(v)).not.toBeNull();
    }
    expect(v.state.doc.toString()).toBe(CODE);
    expect(changes).toEqual([]);
  });

  it("is entered with the arrow keys", () => {
    const { v } = mountCode();
    v.dispatch({ selection: { anchor: CODE.indexOf("```ts") - 1 } });
    cursorCharRight(v);
    expect(widget(v)).toBeNull();
  });

  it.each([
    ["ArrowDown", "intro", "outro", "```ts"],
    ["ArrowUp", "outro", "intro", "```"],
  ])("goes into the block with %s instead of over it", (key, from, beyond, line) => {
    const { v } = mountCode();
    v.dispatch({ selection: { anchor: CODE.indexOf(from) } });
    // jsdom has no layout: what the browser does is to jump to the text beyond the widget.
    vi.spyOn(v, "moveVertically").mockReturnValue(EditorSelection.cursor(CODE.indexOf(beyond)));
    v.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    expect(v.state.doc.lineAt(v.state.selection.main.head).text).toBe(line);
    expect(widget(v)).toBeNull();
  });

  it("copies the code without the fences and keeps the cursor out", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue();
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const { v, changes } = mountCode();
    const button = widget(v)!.querySelector("button.code-copy")!;
    press(button);
    await vi.waitFor(() => expect(button.textContent).toBe("Copied"));
    expect(writeText).toHaveBeenCalledExactlyOnceWith("const a = 1;\nconst b = 2;\n");
    expect(v.state.selection.main.head).toBe(0);
    expect(widget(v)).not.toBeNull();
    expect(changes).toEqual([]);
  });

  it("puts the cursor on the first code line on a click where no line can be told", () => {
    const { v } = mountCode();
    press(widget(v)!.querySelector("pre")!);
    expect(v.state.selection.main.head).toBe(CODE.indexOf("const a = 1;") + "const a = 1;".length);
    expect(widget(v)).toBeNull();
  });

  it("puts the cursor on the clicked line", () => {
    const { v } = mountCode();
    const code = widget(v)!.querySelector("code")!;
    // The `const` of the second line, as the browser reports the point under the pointer.
    const second = code.querySelectorAll(".hljs-keyword")[1].firstChild!;
    Object.assign(document, {
      caretPositionFromPoint: () => ({ offsetNode: second, offset: 2 }),
    });
    press(code);
    expect(v.state.selection.main.head).toBe(CODE.indexOf("const b = 2;") + "const b = 2;".length);
  });

  it("leaves an unclosed fence as source", () => {
    const { v } = mountCode("intro\n\n```ts\nconst a = 1;");
    expect(widget(v)).toBeNull();
    expect(v.dom.textContent).toContain("```ts");
  });

  it("leaves a fence of a plugin as source, so it is not drawn twice", () => {
    const { v } = mountCode("intro\n\n```chart\nx\n```\n\n```ts\ny\n```", (l) => l === "chart");
    expect(v.dom.querySelectorAll(".cm-live-code-block").length).toBe(1);
    expect(v.dom.textContent).toContain("```chart");
  });
});
