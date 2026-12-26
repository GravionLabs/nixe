// @vitest-environment jsdom
import { clearTranslations, loadTranslations } from "@angular/localize";
import {
  SearchQuery,
  findNext,
  gotoLine,
  openSearchPanel,
  replaceAll,
  replaceNext,
  setSearchQuery,
} from "@codemirror/search";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { parseTranslations } from "../../core/i18n/language";
import { matchCountLabel } from "./editor-extensions";
import { editorBehavior, editorTheme, noteName, searchPhrases } from "./editor-extensions";

/**
 * The editors whose test does not destroy them: each is destroyed after its test, so none answers a later resize of
 * the window with a timer that outlives the file (#1556).
 */
const alive: EditorView[] = [];
function keep(view: EditorView): EditorView {
  alive.push(view);
  return view;
}
afterEach(() => {
  for (const view of alive.splice(0)) view.destroy();
});

function stateWith(
  doc: string,
  search: string,
  caseSensitive = false,
  regexp = false,
): EditorState {
  const state = EditorState.create({
    doc,
    extensions: editorBehavior({ onSave: () => {}, onBlur: () => {}, onLink: () => {} }),
  });
  return state.update({
    effects: setSearchQuery.of(new SearchQuery({ search, caseSensitive, regexp })),
  }).state;
}

describe("matchCountLabel", () => {
  it("is empty without a query", () => {
    expect(matchCountLabel(stateWith("a b", ""))).toBe("");
  });

  it("counts the matches and the current one", () => {
    expect(matchCountLabel(stateWith("foo Foo foo", "foo"))).toBe("1 / 3");
  });

  it("honours case and regex options", () => {
    expect(matchCountLabel(stateWith("foo Foo foo", "foo", true))).toBe("1 / 2");
    expect(matchCountLabel(stateWith("a1 b22", "\\d+", false, true))).toBe("1 / 2");
  });

  it("says when nothing matches", () => {
    expect(matchCountLabel(stateWith("abc", "x"))).toBe("No matches");
  });
});

describe("wikilink hover", () => {
  function mount(onWikilinkHover: (h: unknown) => void) {
    const parent = document.createElement("div");
    document.body.append(parent);
    const view = keep(
      new EditorView({
        parent,
        state: EditorState.create({
          doc: "see [[Note#Head|Alias]] now",
          extensions: editorBehavior({
            onSave: () => {},
            onBlur: () => {},
            onLink: () => {},
            onWikilinkHover,
          }),
        }),
      }),
    );
    return view;
  }

  it("reports the wikilink under the pointer with the modifier state", () => {
    const calls: unknown[] = [];
    const view = mount((h) => calls.push(h));
    // jsdom has no layout: place the pointer through the view's own coordinate lookup.
    view.posAtCoords = () => 8;
    view.coordsAtPos = () => ({ left: 10, right: 20, top: 5, bottom: 20 });
    view.contentDOM.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, metaKey: true }));
    expect(calls).toEqual([
      {
        value: "Note#Head|Alias",
        anchor: { left: 10, right: 20, top: 5, bottom: 20 },
        modifier: true,
      },
    ]);
  });

  it("reports null off a wikilink and when the pointer leaves", () => {
    const calls: unknown[] = [];
    const view = mount((h) => calls.push(h));
    view.posAtCoords = () => 1;
    view.contentDOM.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    view.contentDOM.dispatchEvent(new MouseEvent("mouseleave"));
    expect(calls).toEqual([null, null]);
  });
});

describe("link clicks", () => {
  function mount(plain: boolean) {
    const opened: Array<[string, string, boolean]> = [];
    const parent = document.createElement("div");
    document.body.append(parent);
    const view = keep(
      new EditorView({
        parent,
        state: EditorState.create({
          doc: "[[Note]] [t](https://a.b/c) https://d.e plain",
          extensions: editorBehavior({
            onSave: () => {},
            onBlur: () => {},
            onLink: (l, newTab) => opened.push([l.kind, l.target, newTab]),
            opensOnPlainClick: () => plain,
          }),
        }),
      }),
    );
    const click = (pos: number, init: MouseEventInit = {}) => {
      view.posAtCoords = () => pos;
      const e = new MouseEvent("mousedown", { bubbles: true, cancelable: true, ...init });
      view.contentDOM.dispatchEvent(e);
      return e.defaultPrevented;
    };
    return { opened, click };
  }

  it("opens every kind with the modifier", () => {
    const { opened, click } = mount(false);
    expect(click(3, { ctrlKey: true })).toBe(true);
    click(14, { metaKey: true });
    click(34, { ctrlKey: true });
    expect(opened).toEqual([
      ["wikilink", "Note", true],
      ["markdown", "https://a.b/c", true],
      ["url", "https://d.e", true],
    ]);
  });

  it("leaves a click without modifier to the editor where it does not open", () => {
    const { opened, click } = mount(false);
    click(14);
    expect(opened).toEqual([]);
  });

  it("opens in the same tab on a plain click where the preview is drawn", () => {
    const { opened, click } = mount(true);
    expect(click(14)).toBe(true);
    expect(opened).toEqual([["markdown", "https://a.b/c", false]]);
  });

  it("leaves anchor-only and unsafe links to the editor", () => {
    const opened: string[] = [];
    // CodeMirror's own mousedown handling runs for a click nobody takes; jsdom lacks the layout API.
    Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
    const view = keep(
      new EditorView({
        parent: document.body,
        state: EditorState.create({
          doc: "[a](#top) [b](javascript:x)",
          extensions: editorBehavior({
            onSave: () => {},
            onBlur: () => {},
            onLink: (l) => opened.push(l.target),
          }),
        }),
      }),
    );
    for (const pos of [2, 18]) {
      view.posAtCoords = () => pos;
      view.contentDOM.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, ctrlKey: true }));
    }
    expect(opened).toEqual([]);
  });

  it("does not open from the middle of plain text", () => {
    const { opened, click } = mount(true);
    click(43, { ctrlKey: true });
    expect(opened).toEqual([]);
  });
});

describe("live preview widget styles", () => {
  it("resets the white space the editor's line wrapping inherits", () => {
    const view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: "x", extensions: [editorTheme(false, 100)] }),
    });
    const css = [...document.querySelectorAll("style")].map((s) => s.textContent).join("\n");
    const rule = /\.cm-live-block\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toMatch(/white-space:\s*normal/);
    expect(rule).toMatch(/word-break:\s*normal/);
    expect(rule).toMatch(/overflow-wrap:\s*normal/);
    view.destroy();
  });
});

describe("note padding and width (#1401)", () => {
  it("takes them from the content tokens, so the mobile layout overrides them", () => {
    const view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: "x", extensions: [editorTheme(false, 100)] }),
    });
    const css = [...document.querySelectorAll("style")].map((s) => s.textContent).join("\n");
    const rule = /\.cm-content\s*\{[^}]*max-width[^}]*\}/.exec(css)?.[0] ?? "";
    expect(rule).toContain("var(--nixe-content-width, 980px)");
    expect(rule).toContain("var(--nixe-content-padding-x, 40px)");
    view.destroy();
  });
});

describe("caret above the keyboard (#1532)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  function mount(userAgent: string) {
    vi.stubGlobal("navigator", { userAgent, maxTouchPoints: 5, platform: "", vendor: "" });
    vi.stubGlobal("innerHeight", 800);
    const view = new EditorView({
      parent: document.body,
      state: EditorState.create({
        doc: "one\ntwo",
        extensions: editorBehavior({ onSave: () => {}, onBlur: () => {}, onLink: () => {} }),
      }),
    });
    const scrolled = vi.spyOn(EditorView, "scrollIntoView");
    return { view, scrolled };
  }

  function resize(height: number): void {
    vi.stubGlobal("innerHeight", height);
    window.dispatchEvent(new Event("resize"));
  }

  const android = "Mozilla/5.0 (Linux; Android 16; wv)";

  it("scrolls the caret into view when the window of the focused editor gets lower", () => {
    const { view, scrolled } = mount(android);
    vi.spyOn(view, "hasFocus", "get").mockReturnValue(true);
    view.dispatch({ selection: { anchor: 5 } });
    resize(460);
    expect(scrolled).toHaveBeenCalledExactlyOnceWith(5);
    view.destroy();
  });

  it("leaves the scroll alone for a higher window and without the focus", () => {
    const { view, scrolled } = mount(android);
    const focus = vi.spyOn(view, "hasFocus", "get").mockReturnValue(false);
    resize(460);
    focus.mockReturnValue(true);
    resize(800);
    expect(scrolled).not.toHaveBeenCalled();
    view.destroy();
  });

  it("does nothing on other platforms, and nothing once the editor is destroyed", () => {
    const desktop = mount("Mozilla/5.0 (X11; Linux x86_64)");
    vi.spyOn(desktop.view, "hasFocus", "get").mockReturnValue(true);
    resize(460);
    desktop.view.destroy();
    const phone = mount(android);
    vi.spyOn(phone.view, "hasFocus", "get").mockReturnValue(true);
    phone.view.destroy();
    resize(300);
    expect(phone.scrolled).not.toHaveBeenCalled();
  });
});

describe("frontmatter styling", () => {
  function render(doc: string): HTMLElement {
    const parent = document.createElement("div");
    document.body.append(parent);
    const view = keep(
      new EditorView({
        parent,
        state: EditorState.create({
          doc,
          extensions: editorBehavior({ onSave: () => {}, onBlur: () => {}, onLink: () => {} }),
        }),
      }),
    );
    // The parser runs in the first slice; make sure the tree is complete before reading.
    view.requestMeasure();
    return view.dom;
  }

  it("draws the frontmatter lines without a heading or syntax class", () => {
    const dom = render("---\ntitle: Note\ntags: [a, b]\n---\n\nBody");
    const lines = [...dom.querySelectorAll(".cm-line")].slice(0, 4);
    expect(lines).toHaveLength(4);
    for (const line of lines) {
      expect(line.querySelector("[class*='cm-md-']")).toBeNull();
    }
  });

  it("keeps a rule after a paragraph in the body a Setext heading", () => {
    const dom = render("---\ntitle: Note\n---\n\nBody text\n---\n");
    expect(dom.querySelector(".cm-md-h2")?.textContent).toContain("Body text");
  });
});

// Runs last: an editor left alive by a test above would answer this resize with a timer, which fired after jsdom was
// torn down on a slow runner and failed the run (#1556).
describe("teardown (#1556)", () => {
  it("leaves no editor listening on the window", () => {
    vi.useFakeTimers();
    try {
      window.dispatchEvent(new Event("resize"));
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("noteName", () => {
  const label = (view: EditorView) => view.contentDOM.getAttribute("aria-label");

  it("names the text field after the note, also in the state that replaces it", () => {
    const view = keep(
      new EditorView({ state: EditorState.create({ extensions: noteName("Ideas") }) }),
    );
    expect(label(view)).toBe("Note Ideas");
    view.setState(EditorState.create({ extensions: noteName("Plans") }));
    expect(label(view)).toBe("Note Plans");
  });
});

/** The texts `@codemirror/search` asks `state.phrase` for, read from the installed package. */
function usedPhrases(): string[] {
  const source = readFileSync(createRequire(import.meta.url).resolve("@codemirror/search"), "utf8");
  const calls = [...source.matchAll(/\bphrase\((?:view, )?"([^"]*)"/g)];
  // Every other `phrase(` is the helper of the package itself: a text built another way would be missed.
  const others = source
    .replace(/\bphrase\((?:view, )?"[^"]*"/g, "")
    .replace("function phrase(view, phrase) { return view.state.phrase(phrase); }", "");
  expect(others).not.toMatch(/\bphrase\(/);
  return [...new Set(calls.map((call) => call[1]))];
}

describe("search phrases", () => {
  it("has each phrase of the installed @codemirror/search", () => {
    expect(Object.keys(searchPhrases()).sort()).toEqual(usedPhrases().sort());
  });

  describe("in German", () => {
    beforeAll(() => {
      const file = resolve(__dirname, "../../../locale/messages.de.json");
      const translations = parseTranslations(JSON.parse(readFileSync(file, "utf8")));
      if (translations === null) throw new Error("messages.de.json has no translations");
      loadTranslations(translations);
    });

    afterAll(() => clearTranslations());

    function mount() {
      const announced: string[] = [];
      const parent = document.createElement("div");
      document.body.append(parent);
      const view = keep(
        new EditorView({
          parent,
          state: EditorState.create({
            doc: "foo\nfoo foo",
            extensions: [
              editorBehavior({ onSave: () => {}, onBlur: () => {}, onLink: () => {} }),
              EditorView.updateListener.of((update) => {
                for (const transaction of update.transactions)
                  for (const effect of transaction.effects)
                    if (effect.is(EditorView.announce)) announced.push(effect.value);
              }),
            ],
          }),
        }),
      );
      return { view, announced };
    }

    it("translates every phrase", () => {
      for (const [english, german] of Object.entries(searchPhrases()))
        expect(german, english).not.toBe(english);
    });

    it("shows the texts and labels of the panel in German", () => {
      const { view } = mount();
      openSearchPanel(view);
      const panel = view.dom.querySelector(".cm-search")!;
      const field = (name: string) => panel.querySelector(`input[name=${name}]`)!;
      for (const [name, text] of [
        ["search", "Suchen"],
        ["replace", "Ersetzen"],
      ]) {
        expect(field(name).getAttribute("placeholder")).toBe(text);
        expect(field(name).getAttribute("aria-label")).toBe(text);
      }
      expect([...panel.querySelectorAll(".cm-button")].map((b) => b.textContent)).toEqual([
        "weiter",
        "zurück",
        "alle",
        "ersetzen",
        "alle ersetzen",
      ]);
      expect([...panel.querySelectorAll("label")].map((l) => l.textContent)).toEqual([
        "Groß-/Kleinschreibung",
        "Regulärer Ausdruck",
        "ganzes Wort",
      ]);
      expect(panel.querySelector("[name=close]")?.getAttribute("aria-label")).toBe("schließen");
    });

    it("shows the go to line panel in German", () => {
      const { view } = mount();
      gotoLine(view);
      const panel = view.dom.querySelector(".cm-goto-line")!;
      expect(panel.textContent).toContain("Gehe zu Zeile");
      expect(panel.textContent).toContain("Los");
    });

    it("announces the current and the replaced matches in German", () => {
      const { view, announced } = mount();
      view.dispatch({
        effects: setSearchQuery.of(new SearchQuery({ search: "foo", replace: "bar" })),
      });
      findNext(view);
      expect(announced.at(-1)).toMatch(/^aktueller Treffer\. .* in Zeile 1\.$/s);
      replaceNext(view);
      expect(announced).toContain("Treffer ersetzt in Zeile 1.");
      replaceAll(view);
      expect(announced.at(-1)).toBe("2 Treffer ersetzt.");
    });
  });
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
