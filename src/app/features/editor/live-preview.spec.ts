// @vitest-environment jsdom
import { EditorSelection, EditorState } from "@codemirror/state";
import { cursorCharRight } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";

import type { EditorLink } from "../../core/editor/editor-core";
import type { PropertiesActions, PropertiesHandle } from "./live-preview";
import { livePreview } from "./live-preview";
import type { PropertiesDisplay } from "../../core/settings/settings-core";

const DOC = [
  "# Title",
  "",
  "Some **bold** text",
  "",
  "| a | b |",
  "| - | - |",
  "| 1 | 2 |",
  "",
  "```mermaid",
  "graph TD",
  "```",
  "",
  "- [ ] task",
  "- item",
].join("\n");

let view: EditorView | undefined;

function mount(doc: string, cursor: number): EditorView {
  const parent = document.createElement("div");
  document.body.append(parent);
  view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      selection: { anchor: cursor },
      extensions: livePreview({
        render: (el, source, kind) => {
          el.textContent = `rendered ${kind}: ${source.split("\n")[0]}`;
        },
      }),
    }),
  });
  return view;
}

const posOf = (needle: string) => DOC.indexOf(needle);

afterEach(() => {
  view?.destroy();
  view = undefined;
  document.body.innerHTML = "";
});

describe("livePreview", () => {
  it("renders table and diagram as widgets while the cursor is elsewhere", () => {
    const v = mount(DOC, 0);
    const widgets = [...v.dom.querySelectorAll(".cm-live-block")].map((w) => w.textContent);
    expect(widgets).toEqual([
      "rendered table: arendered table: brendered table: 1rendered table: 2",
      "rendered mermaid: ```mermaid",
    ]);
    expect(v.dom.textContent).not.toContain("| 1 | 2 |");
  });

  it("shows the source of the block that holds the cursor", () => {
    const v = mount(DOC, posOf("| 1 | 2 |") + 2);
    const widgets = [...v.dom.querySelectorAll(".cm-live-block")].map((w) => w.textContent);
    expect(widgets).toEqual(["rendered mermaid: ```mermaid"]);
    expect(v.dom.textContent).toContain("| 1 | 2 |");
  });

  it("renders the block again when the cursor leaves it, and keeps the text", () => {
    const v = mount(DOC, posOf("graph TD") + 2);
    expect(v.dom.querySelectorAll(".cm-live-mermaid").length).toBe(0);
    v.dispatch({ selection: { anchor: 0 } });
    expect(v.dom.querySelectorAll(".cm-live-mermaid").length).toBe(1);
    expect(v.state.doc.toString()).toBe(DOC);
  });

  it("hides inline syntax outside the cursor's paragraph only", () => {
    const v = mount(DOC, posOf("Some"));
    expect(v.dom.textContent).toContain("**bold**");
    expect(v.dom.textContent).not.toContain("# Title");
    v.dispatch({ selection: { anchor: 0 } });
    expect(v.dom.textContent).toContain("# Title");
    expect(v.dom.textContent).not.toContain("**bold**");
  });

  it("draws list markers as bullets and tasks as a checkbox", () => {
    const v = mount(DOC, 0);
    expect(v.dom.querySelector(".cm-live-bullet")).not.toBeNull();
    const box = v.dom.querySelector<HTMLInputElement>("input.cm-live-task");
    expect(box?.checked).toBe(false);
  });

  const names = (v: EditorView) =>
    [...v.dom.querySelectorAll("input.cm-live-task")].map((b) => b.getAttribute("aria-label"));

  it("names each checkbox with the text of its task, without the hidden syntax", () => {
    const v = mount(
      "x\n\n- [ ] Buy **milk** at `the shop`\n- [x] Read [[notes/a|the note]] and [docs](u.md)",
      0,
    );
    expect(names(v)).toEqual(["Buy milk at the shop", "Read the note and docs"]);
  });

  it("gives a task without text a generic name", () => {
    const v = mount("x\n\n- [ ]\n- [x]   ", 0);
    expect(names(v)).toEqual(["Task", "Task"]);
  });

  it("renames the checkbox when the text of its task changes", () => {
    const v = mount("x\n\n- [ ] old", 0);
    v.dispatch({
      changes: { from: v.state.doc.length - 3, to: v.state.doc.length, insert: "new" },
    });
    expect(names(v)).toEqual(["new"]);
  });

  it("toggles the task from the checkbox", () => {
    const v = mount(DOC, 0);
    const box = v.dom.querySelector<HTMLElement>("input.cm-live-task")!;
    box.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    expect(v.state.doc.toString()).toContain("- [x] task");
  });

  it("puts the cursor into a mermaid block on a click", () => {
    const v = mount(DOC, 0);
    v.dom
      .querySelector<HTMLElement>(".cm-live-mermaid")!
      .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    expect(v.state.selection.main.head).toBe(posOf("```mermaid") + "```mermaid".length);
    expect(v.dom.querySelector(".cm-live-mermaid")).toBeNull();
  });

  it("leaves a click on a link inside a widget alone", () => {
    const v = mount(DOC, 0);
    const widget = v.dom.querySelector<HTMLElement>(".cm-live-mermaid")!;
    widget.innerHTML = '<a href="https://example.com">x</a>';
    const ev = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 });
    widget.querySelector("a")!.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(v.state.selection.main.head).toBe(0);
    expect(v.dom.querySelector(".cm-live-mermaid")).not.toBeNull();
  });

  it("is not drawn without the extension", () => {
    const parent = document.createElement("div");
    document.body.append(parent);
    view = new EditorView({ parent, state: EditorState.create({ doc: DOC }) });
    expect(view.dom.querySelectorAll(".cm-live-block").length).toBe(0);
    expect(view.dom.textContent).toContain("**bold**");
  });

  describe("frontmatter", () => {
    const FM = "---\ntitle: Hi\ntags:\n  - a\n---\nBody text";

    function mountFm(doc: string, cursor: number, display: PropertiesDisplay = "folded") {
      const mounted: { el: HTMLElement; source: string; actions: PropertiesActions }[] = [];
      const updates: string[] = [];
      let destroyed = 0;
      const parent = document.createElement("div");
      document.body.append(parent);
      view = new EditorView({
        parent,
        state: EditorState.create({
          doc,
          selection: { anchor: cursor },
          extensions: livePreview({
            render: () => undefined,
            propertiesDisplay: () => display,
            mountProperties: (el, source, actions): PropertiesHandle => {
              mounted.push({ el, source, actions });
              el.textContent = `properties ${source.split("\n")[1]}`;
              return {
                update: (text) => updates.push(text),
                destroy: () => destroyed++,
              };
            },
          }),
        }),
      });
      return { v: view, mounted, updates, destroyed: () => destroyed };
    }

    it("draws the frontmatter as the properties block instead of the YAML", () => {
      const { v, mounted } = mountFm(FM, 0);
      expect(v.dom.querySelectorAll(".cm-live-properties").length).toBe(1);
      expect(mounted[0].source).toBe("---\ntitle: Hi\ntags:\n  - a\n---");
      expect(v.dom.textContent).not.toContain("tags:");
      expect(v.dom.textContent).toContain("Body text");
    });

    it("shows the YAML, smaller, while the cursor is in the frontmatter", () => {
      const { v } = mountFm(FM, FM.indexOf("title"));
      expect(v.dom.querySelector(".cm-live-properties")).toBeNull();
      expect(v.dom.querySelectorAll(".cm-live-frontmatter").length).toBe(5);
      expect(v.dom.textContent).toContain("title: Hi");
    });

    it("keeps the block when the cursor is at the start of the note and enters it on a move", () => {
      const { v } = mountFm(FM, 0);
      expect(v.dom.querySelector(".cm-live-properties")).not.toBeNull();
      v.dispatch({ selection: { anchor: FM.indexOf("Body") } });
      expect(v.dom.querySelector(".cm-live-properties")).not.toBeNull();
      v.dispatch({ selection: { anchor: 3 } });
      expect(v.dom.querySelector(".cm-live-properties")).toBeNull();
    });

    it("shows the YAML when the cursor moves on from line 1", () => {
      const { v } = mountFm(FM, 0);
      cursorCharRight(v);
      expect(v.dom.querySelector(".cm-live-properties")).toBeNull();
      expect(v.dom.textContent).toContain("title: Hi");
    });

    it("replaces the frontmatter with the edited text and keeps the body", () => {
      const { v, mounted } = mountFm(FM, 0);
      mounted[0].actions.edit("---\ntitle: New\n---");
      expect(v.state.doc.toString()).toBe("---\ntitle: New\n---\nBody text");
    });

    it("puts the cursor into the frontmatter on Edit as source", () => {
      const { v, mounted } = mountFm(FM, 0);
      mounted[0].actions.showSource();
      expect(v.state.selection.main.head).toBe(FM.indexOf("\n", 4));
      expect(v.dom.querySelector(".cm-live-properties")).toBeNull();
      expect(v.dom.textContent).toContain("title: Hi");
    });

    it("removes the block with its widget when the cursor enters the frontmatter", () => {
      const { v, mounted, destroyed } = mountFm(FM, FM.indexOf("Body"));
      expect(mounted.length).toBe(1);
      v.dispatch({ selection: { anchor: 3 } });
      expect(destroyed()).toBe(1);
      v.dispatch({ selection: { anchor: v.state.doc.length } });
      expect(mounted.length).toBe(2);
    });

    it("updates the block in place when the frontmatter text changes under it", () => {
      const { v, mounted, updates } = mountFm(FM, FM.indexOf("Body"));
      v.dispatch({ changes: { from: FM.indexOf("Hi"), to: FM.indexOf("Hi") + 2, insert: "Yo" } });
      expect(mounted.length).toBe(1);
      expect(updates).toEqual(["---\ntitle: Yo\ntags:\n  - a\n---"]);
    });

    it("draws nothing for hidden properties", () => {
      const { v, mounted } = mountFm(FM, FM.indexOf("Body"), "hidden");
      expect(mounted.length).toBe(0);
      expect(v.dom.textContent).not.toContain("title");
      expect(v.dom.textContent).toContain("Body text");
    });

    it("shows the warning and the YAML of an invalid frontmatter", () => {
      const bad = "---\ntitle: [unclosed\n---\nBody";
      const { v, mounted } = mountFm(bad, bad.indexOf("Body"));
      expect(mounted.length).toBe(0);
      expect(v.dom.querySelector(".cm-live-frontmatter-warning")?.textContent).toContain(
        "Invalid frontmatter",
      );
      expect(v.dom.textContent).toContain("title: [unclosed");
    });

    it("shows no warning for an invalid frontmatter when the properties are hidden", () => {
      const bad = "---\ntitle: [unclosed\n---\nBody";
      const { v } = mountFm(bad, bad.indexOf("Body"), "hidden");
      expect(v.dom.querySelector(".cm-live-frontmatter-warning")).toBeNull();
    });

    it("keeps the YAML as source without a properties hook", () => {
      const parent = document.createElement("div");
      document.body.append(parent);
      view = new EditorView({
        parent,
        state: EditorState.create({
          doc: FM,
          selection: { anchor: FM.indexOf("Body") },
          extensions: livePreview({ render: () => undefined }),
        }),
      });
      expect(view.dom.textContent).toContain("title: Hi");
    });
  });
});

describe("livePreview bases", () => {
  const BASES = "```base\nviews: []\n```\n\n```base\nviews: []\n```\n\n![[A.base]]\n\nend";

  function mountBases(doc: string) {
    const mounted: string[] = [];
    const destroyed: string[] = [];
    const parent = document.body.appendChild(document.createElement("div"));
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc,
        selection: { anchor: doc.length },
        extensions: livePreview({
          render: () => undefined,
          mountBase: (el, origin, occurrence) => {
            const id = `${JSON.stringify(origin)} ${occurrence}`;
            mounted.push(id);
            el.innerHTML = '<header>h</header><div class="table"><span>cell</span></div>';
            return { destroy: () => void destroyed.push(id) };
          },
        }),
      }),
    });
    return { v: view, mounted, destroyed };
  }

  it("mounts one base per block and embed and counts equal ones", () => {
    const { mounted } = mountBases(BASES);
    expect(mounted).toEqual([
      '{"source":"views: []\\n"} 0',
      '{"source":"views: []\\n"} 1',
      '{"embed":"A.base"} 0',
    ]);
  });

  it("removes only the base the cursor enters, and keeps the others mounted", () => {
    const { v, mounted, destroyed } = mountBases(BASES);
    v.dispatch({ selection: { anchor: 3 } });
    expect(destroyed).toEqual(['{"source":"views: []\\n"} 0']);
    v.dispatch({ changes: { from: v.state.doc.length, insert: " more" } });
    expect(mounted.length).toBe(3);
    v.destroy();
    expect(destroyed.length).toBe(3);
    view = undefined;
  });

  it("counts bases that show the same, however they are written", () => {
    const { mounted } = mountBases("![[A.base]]\n![[A.base|300]]\n\nend");
    expect(mounted).toEqual(['{"embed":"A.base"} 0', '{"embed":"A.base"} 1']);
  });

  it("keeps the source without the hook", () => {
    const v = mount(BASES, BASES.length);
    expect(v.dom.querySelector(".cm-live-base")).toBeNull();
    expect(v.dom.textContent).toContain("![[A.base]]");
  });

  it("puts the cursor into the block on a click outside its own parts only", () => {
    const { v } = mountBases(BASES);
    const press = (selector: string) =>
      v.dom
        .querySelector(selector)!
        .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    press(".cm-live-base .table span");
    expect(v.state.selection.main.head).toBe(BASES.length);
    press(".cm-live-base header");
    expect(v.state.selection.main.head).toBe("```base".length);
  });
});

describe("links in a rendered block", () => {
  const CALLOUT = "intro\n\n> [!note]\n> | a |\n> | - |\n> | [[Note]] |\n\noutro";
  const HTML = [
    '<table><tr><td><a class="wikilink" data-target="Note" href="#">Note</a></td>',
    '<td><a href="https://example.com"><strong>x</strong></a></td>',
    '<td><a class="tag" href="#" data-tag="t">#t</a><a href="#top">top</a></td></tr></table>',
  ].join("");

  function mountCallout(openLink?: (link: EditorLink, newTab: boolean) => void): EditorView {
    const parent = document.createElement("div");
    document.body.append(parent);
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: CALLOUT,
        selection: { anchor: 0 },
        extensions: livePreview({ render: (el) => (el.innerHTML = HTML), openLink }),
      }),
    });
    return view;
  }

  const click = (v: EditorView, selector: string, init: MouseEventInit = {}) => {
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
    v.dom.querySelector(`.cm-live-callout ${selector}`)!.dispatchEvent(event);
    return event;
  };

  it("opens a wikilink and, from a child of the anchor, a URL", () => {
    const opened: [EditorLink, boolean][] = [];
    const v = mountCallout((l, n) => opened.push([l, n]));
    expect(click(v, "a.wikilink").defaultPrevented).toBe(true);
    expect(click(v, "strong").defaultPrevented).toBe(true);
    expect(opened).toEqual([
      [{ kind: "wikilink", from: 0, to: 0, target: "Note" }, false],
      [{ kind: "markdown", from: 0, to: 0, target: "https://example.com" }, false],
    ]);
  });

  it("asks for a new tab with Ctrl or Cmd", () => {
    const opened: boolean[] = [];
    const v = mountCallout((_, n) => opened.push(n));
    click(v, "a.wikilink", { ctrlKey: true });
    click(v, "a.wikilink", { metaKey: true });
    expect(opened).toEqual([true, true]);
  });

  it("opens nothing for tags, same-note anchors and shift or alt clicks, and stays in the app", () => {
    const opened: unknown[] = [];
    const v = mountCallout((l) => opened.push(l));
    expect(click(v, "a.tag").defaultPrevented).toBe(true);
    expect(click(v, 'a[href="#top"]').defaultPrevented).toBe(true);
    click(v, "a.wikilink", { shiftKey: true });
    click(v, "a.wikilink", { altKey: true });
    expect(opened).toEqual([]);
  });

  it("leaves clicks beside a link, and all clicks without the hook, alone", () => {
    const opened: unknown[] = [];
    expect(
      click(
        mountCallout((l) => opened.push(l)),
        "td",
      ).defaultPrevented,
    ).toBe(false);
    expect(opened).toEqual([]);
    view?.destroy();
    document.body.innerHTML = "";
    expect(click(mountCallout(), "a.wikilink").defaultPrevented).toBe(false);
  });
});

describe("livePreview with several cursors", () => {
  const two = (doc: string, a: number, b: number) => {
    const v = mount(doc, a);
    v.setState(
      EditorState.create({
        doc,
        selection: EditorSelection.create([EditorSelection.cursor(a), EditorSelection.cursor(b)]),
        extensions: [
          EditorState.allowMultipleSelections.of(true),
          livePreview({ render: (el) => (el.textContent = "rendered") }),
        ],
      }),
    );
    return v;
  };
  const lines = (v: EditorView) =>
    [...v.dom.querySelectorAll(".cm-line")].map((l) => l.textContent);

  it("shows the marks of every line that holds a cursor", () => {
    const doc = "**a**\n\n**b**\n\n**c**";
    const v = two(doc, 2, doc.indexOf("b"));
    expect(lines(v)).toEqual(["**a**", "", "**b**", "", "c"]);
  });

  it("adds a cursor on Alt+click on a rendered block", () => {
    const v = mount("text\n\n> [!note] head\n> body", 0);
    v.setState(
      EditorState.create({
        doc: v.state.doc,
        extensions: [
          EditorState.allowMultipleSelections.of(true),
          livePreview({ render: (el) => (el.textContent = "rendered") }),
        ],
      }),
    );
    v.dom
      .querySelector(".cm-live-block")!
      .dispatchEvent(
        new MouseEvent("mousedown", { button: 0, altKey: true, bubbles: true, cancelable: true }),
      );
    expect(v.state.selection.ranges).toHaveLength(2);
  });
});
