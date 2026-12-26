import { closeBrackets, closeBracketsKeymap, insertBracket } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import {
  getSearchQuery,
  openSearchPanel,
  search,
  searchKeymap,
  searchPanelOpen,
} from "@codemirror/search";
import { EditorSelection, EditorState, Prec } from "@codemirror/state";
import type { Extension, Range, SelectionRange } from "@codemirror/state";
import type { DecorationSet, ViewUpdate, Command } from "@codemirror/view";
import { Decoration, EditorView, ViewPlugin, drawSelection, keymap } from "@codemirror/view";

import type { CompletionData } from "./completion";
import { completionExtension } from "./completion";
import { indentLines, outdentLines } from "./indent";
import { detectPlatform } from "../../core/appearance/appearance-core";
import type { EditorLink } from "../../core/editor/editor-core";
import { classifyHref } from "../../core/markdown/link-resolver";
import { inlineTokens, linkAt, nodeClass, tokenAt } from "../../core/editor/editor-core";

const CODE_NODES = new Set(["FencedCode", "CodeBlock", "InlineCode", "CommentBlock", "HTMLBlock"]);

export function inCode(state: EditorState, pos: number): boolean {
  for (
    let node: { name: string; parent: unknown } | null = syntaxTree(state).resolveInner(pos, 1);
    node;
  ) {
    if (CODE_NODES.has(node.name)) return true;
    node = node.parent as typeof node;
  }
  return false;
}

/** What gets its closing partner while typing; CodeMirror inserts, skips and deletes the pairs. */
const PAIRED = ["(", "[", "{", '"', "`"];
/** What wraps a selection, besides being paired: the Markdown marks. */
const MARKS = ["*", "_", "=", "~", "$"];
/** What is still paired and wraps inside code. */
const CODE_PAIRED = new Set(["(", "[", "{", '"']);
const CLOSING: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

/**
 * Whether text typed at `pos` lands in a code block or in inline code. Unlike `inCode`, the outer edge
 * of a code span is outside, and the end of an unclosed block is inside. A node the selection covers
 * as a whole does not count: what wraps it stays outside.
 */
function typesIntoCode(state: EditorState, pos: number, selection: SelectionRange): boolean {
  const tree = ensureSyntaxTree(state, pos, 100) ?? syntaxTree(state);
  for (const side of [-1, 1] as const) {
    for (let node = tree.resolveInner(pos, side); node.parent; node = node.parent) {
      const { name, from, to } = node;
      const inside =
        name === "InlineCode"
          ? from < pos && pos < to
          : name === "FencedCode"
            ? from < pos && pos <= to
            : name === "CodeBlock" && from <= pos && pos <= to;
      if (inside && (selection.empty || selection.from > from || selection.to < to)) return true;
    }
  }
  return false;
}

/** The input handler in front of CodeMirror's `closeBrackets`: wrapping, code and fences. */
function pairInput(view: EditorView, from: number, to: number, text: string): boolean {
  const { state } = view;
  const main = state.selection.main;
  // As `closeBrackets` decides it: Android keeps a composition open while a word is typed.
  const composing =
    detectPlatform(navigator.userAgent) === "android" ? view.composing : view.compositionStarted;
  if (composing || state.readOnly) return false;
  if (from !== main.from || to !== main.to) return false;
  if (!PAIRED.includes(text) && !MARKS.includes(text)) return false;
  const code =
    !CODE_PAIRED.has(text) &&
    (typesIntoCode(state, main.from, main) || typesIntoCode(state, main.to, main));
  const plain = () => {
    view.dispatch(state.replaceSelection(text), { scrollIntoView: true, userEvent: "input.type" });
    return true;
  };
  if (!main.empty) {
    // In code the typed character replaces the selection: `closeBrackets` must not wrap a backtick.
    if (code) return plain();
    const close = CLOSING[text] ?? text;
    view.dispatch(
      state.changeByRange((range) => ({
        changes: [
          { from: range.from, insert: text },
          { from: range.to, insert: close },
        ],
        range: EditorSelection.range(range.anchor + 1, range.head + 1),
      })),
      { scrollIntoView: true, userEvent: "input.type" },
    );
    return true;
  }
  if (text !== "`") return false; // Marks are not paired; CodeMirror pairs the rest.
  // The third backtick opens a fence: pairing it would leave four.
  const fence = /^\s*``$/.test(state.sliceDoc(state.doc.lineAt(from).from, from));
  // Typing over an inserted backtick changes nothing and stays CodeMirror's, also in code.
  if (!fence && (!code || insertBracket(state, text)?.newDoc.eq(state.doc))) return false;
  return plain();
}

/**
 * Brackets, quotes and backticks get their closing partner, and a selection is wrapped by them or by a
 * Markdown mark. A setting turns it off, so it is not part of `editorBehavior`.
 */
export function autoPair(): Extension {
  return [
    EditorState.languageData.of(() => [{ closeBrackets: { brackets: PAIRED } }]),
    Prec.high(EditorView.inputHandler.of(pairInput)),
    closeBrackets(),
    Prec.highest(keymap.of([...closeBracketsKeymap])),
  ];
}

/** The end offset of the frontmatter block (through its closing fence); 0 when the note has none. */
function frontmatterEndOffset(state: EditorState): number {
  const { doc } = state;
  if (doc.line(1).text.trimEnd() !== "---") return 0;
  for (let n = 2; n <= doc.lines; n++) {
    const line = doc.line(n);
    const t = line.text.trimEnd();
    if (t === "---" || t === "...") return line.to;
  }
  return 0;
}

function build(view: EditorView): DecorationSet {
  const { state } = view;
  const ranges: Range<Decoration>[] = [];
  // The Markdown parser reads the YAML as a Setext heading with link marks: it gets no styling.
  const frontmatterEnd = frontmatterEndOffset(state);
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter(node) {
        if (node.from < frontmatterEnd) return node.to > frontmatterEnd;
        const cls = nodeClass(node.name);
        if (cls && node.to > node.from)
          ranges.push(Decoration.mark({ class: cls }).range(node.from, node.to));
        return undefined;
      },
    });
    for (let pos = from; pos <= to;) {
      const line = state.doc.lineAt(pos);
      if (
        line.length > 0 &&
        (line.text.includes("[[") || line.text.includes("#")) &&
        !inCode(state, line.from)
      ) {
        for (const t of inlineTokens(line.text)) {
          ranges.push(
            Decoration.mark({ class: t.kind === "wikilink" ? "cm-wikilink" : "cm-tag" }).range(
              line.from + t.from,
              line.from + t.to,
            ),
          );
        }
      }
      pos = line.to + 1;
    }
  }
  return Decoration.set(ranges, true);
}

/** Heading sizes, bold, italic, code, dimmed syntax characters, `[[wikilinks]]` and `#tags`. */
export const markdownStyling = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = build(view);
    }
    update(update: ViewUpdate): void {
      if (
        update.docChanged ||
        update.viewportChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      ) {
        this.decorations = build(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/** Colors come from the app's CSS variables, so the editor follows the theme without a rebuild. */
export function editorTheme(dark: boolean, zoomPercent: number): Extension {
  const heading = (size: number) => ({ fontSize: `${size}em`, fontWeight: "700" });
  return EditorView.theme(
    {
      "&": {
        height: "100%",
        fontSize: `calc(var(--nixe-note-font-size, 14px) * ${zoomPercent / 100})`,
        color: "var(--h-text-color)",
        backgroundColor: "var(--h-content-background)",
      },
      ".cm-scroller": {
        overflow: "auto",
        fontFamily: "inherit",
        lineHeight: "1.6",
        // Keeps the stacking order of the cursor layer inside: it stays below the formatting toolbox.
        isolation: "isolate",
      },
      ".cm-content": {
        maxWidth: "var(--nixe-content-width, 980px)",
        margin: "0 auto",
        // A flex item does not shrink below its min-content width; a table of github-markdown-css
        // (`width: max-content`) made that the whole max width, so the note ran under the edge (#1345).
        minWidth: "0",
        padding:
          // Below: the room of the formatting toolbox (#1211, set by its editor) and of the note bar (#1404).
          "var(--nixe-content-padding-top, 32px) var(--nixe-content-padding-x, 40px) calc(var(--nixe-content-padding-bottom, 80px) + var(--nixe-format-toolbox-space, 0px) + var(--nixe-note-bar-space, 0px))",
        caretColor: "var(--h-text-color)",
      },
      ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--h-text-color)" },
      "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground":
        {
          background: "var(--nixe-selection-background)",
        },
      ".cm-md-h1": heading(1.8),
      ".cm-md-h2": heading(1.5),
      ".cm-md-h3": heading(1.25),
      ".cm-md-h4": heading(1.1),
      ".cm-md-h5": heading(1),
      ".cm-md-h6": { ...heading(1), color: "var(--h-text-muted-color)" },
      ".cm-md-strong": { fontWeight: "700" },
      ".cm-md-em": { fontStyle: "italic" },
      ".cm-md-code": {
        fontFamily: "var(--nixe-font-mono)",
        backgroundColor: "var(--h-surface-frame)",
        borderRadius: "3px",
      },
      ".cm-md-syntax": { opacity: "0.4" },
      // Widgets sit inside .cm-content, whose lineWrapping preserves white space: reset it, or the
      // newline between </thead> and <tbody> splits the table box and header and body size apart.
      ".cm-live-block": {
        margin: "0.4em 0",
        overflowX: "auto",
        whiteSpace: "normal",
        wordBreak: "normal",
        overflowWrap: "normal",
      },
      // No margin: the editor measures the height of a widget without it.
      ".cm-live-block.cm-live-base": { margin: "0", padding: "0.4em 0" },
      ".cm-live-block.cm-live-code-block": { margin: "0", padding: "0.4em 0" },
      // The space around the block is the padding of the widget, which the editor measures.
      ".cm-live-block.cm-live-code-block .code-block > pre": { marginBottom: "0" },
      ".cm-live-bullet": { display: "inline-block", width: "1.1em", textAlign: "center" },
      ".cm-live-task": { margin: "0 0.4em 0 0", verticalAlign: "middle", cursor: "pointer" },
      ".cm-live-code": {
        fontFamily: "var(--nixe-font-mono)",
        backgroundColor: "var(--h-surface-frame)",
      },
      ".cm-live-frontmatter": {
        opacity: "0.6",
        fontFamily: "var(--nixe-font-mono)",
        fontSize: "0.85em",
      },
      ".cm-live-properties": { margin: "0.4em 0", whiteSpace: "normal" },
      ".cm-live-frontmatter-warning": {
        margin: "0.4em 0",
        padding: "8px 12px",
        border: "1px solid var(--h-message-error-border-color)",
        borderRadius: "6px",
        backgroundColor: "var(--h-message-error-background)",
        color: "light-dark(var(--h-red-700), var(--h-red-300))",
        fontSize: "0.85em",
        whiteSpace: "pre-wrap",
      },
      ".cm-wikilink": { color: "var(--h-primary-color)", textDecoration: "underline" },
      ".cm-tag": { color: "var(--h-primary-color)" },
      ".cm-tooltip": {
        backgroundColor: "var(--h-surface-frame)",
        color: "var(--h-text-color)",
        border: "1px solid var(--h-text-muted-color)",
      },
      ".cm-tooltip.cm-tooltip-autocomplete > ul > li": { padding: "2px 8px" },
      ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
        backgroundColor: "var(--h-primary-color)",
        color: "var(--h-content-background)",
      },
      ".cm-panels": { backgroundColor: "var(--h-surface-frame)", color: "var(--h-text-color)" },
      ".cm-panels-top": { borderBottom: "1px solid var(--h-text-muted-color)" },
      ".cm-search": { padding: "6px 10px", fontSize: "0.85em" },
      ".cm-search input, .cm-search button": {
        color: "var(--h-text-color)",
        backgroundColor: "var(--h-content-background)",
        border: "1px solid var(--h-text-muted-color)",
        borderRadius: "3px",
        backgroundImage: "none",
      },
      ".cm-search button:hover": { backgroundColor: "var(--h-surface-frame)" },
      ".cm-search label": { color: "var(--h-text-color)" },
      ".cm-search [name=close]": {
        color: "var(--h-text-color)",
        border: "none",
        backgroundColor: "transparent",
      },
      ".cm-search:not(.cm-replace-on) input[name=replace], .cm-search:not(.cm-replace-on) button[name=replace], .cm-search:not(.cm-replace-on) button[name=replaceAll]":
        { display: "none" },
      ".cm-search-count": { margin: "0 8px", color: "var(--h-text-muted-color)" },
      // A phone (#1870): iOS zooms the page into a field under 16px, and the panel would not fit the width
      // any more. The tokens are those of the mobile override in `styles.scss`; the padding keeps the close
      // button free.
      "html.nixe-mobile & .cm-panel.cm-search": { paddingRight: "52px" },
      "html.nixe-mobile & .cm-panel.cm-search :is(input, button, label)": {
        fontSize: "var(--h-form-field-sm-font-size)",
      },
      "html.nixe-mobile & .cm-panel.cm-search :is(input:not([type=checkbox]), button, label)": {
        minHeight: "var(--nixe-row-height)",
      },
      "html.nixe-mobile & .cm-panel.cm-search label": {
        display: "inline-flex",
        alignItems: "center",
        gap: "var(--h-space-2)",
      },
      "html.nixe-mobile & .cm-panel.cm-search [name=close]": { minWidth: "var(--nixe-row-height)" },
      ".cm-searchMatch": { backgroundColor: "rgb(255 200 0 / 0.35)" },
      ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "rgb(255 140 0 / 0.6)" },
      ".cm-gutters": {
        backgroundColor: "transparent",
        color: "var(--h-text-muted-color)",
        border: "none",
      },
      ".cm-foldGutter .cm-gutterElement": { cursor: "pointer", padding: "0 4px", opacity: "0.5" },
      ".cm-foldGutter .cm-gutterElement:hover": { opacity: "1" },
      ".cm-foldPlaceholder": {
        backgroundColor: "var(--h-surface-frame)",
        color: "var(--h-text-muted-color)",
        border: "1px solid var(--h-text-muted-color)",
        borderRadius: "3px",
        padding: "0 6px",
        margin: "0 4px",
      },
      ".cm-completionDetail": { opacity: "0.6", marginLeft: "0.8em", fontStyle: "normal" },
    },
    { dark },
  );
}

/** Class of the search panel while replace is shown (⌘/Ctrl+⌥+F); plain ⌘/Ctrl+F hides it. */
export const REPLACE_CLASS = "cm-replace-on";

/** Opens the find bar; with `replace` the replace field is shown and focused. */
export function openFind(view: EditorView, replace: boolean): boolean {
  if (!searchPanelOpen(view.state)) openSearchPanel(view);
  const panel = view.dom.querySelector<HTMLElement>(".cm-search");
  panel?.classList.toggle(REPLACE_CLASS, replace);
  const field = panel?.querySelector<HTMLInputElement>(
    replace ? "input[name=replace]" : "input[name=search]",
  );
  field?.focus();
  field?.select();
  return true;
}

const findCommand: Command = (view) => openFind(view, false);
const replaceCommand: Command = (view) => openFind(view, true);

/** Text of the match counter: `3 / 12`, `No matches`, or empty without a query. */
export function matchCountLabel(state: EditorState): string {
  const query = getSearchQuery(state);
  if (!query.valid) return "";
  const { from } = state.selection.main;
  let total = 0;
  let current = 0;
  const cursor = query.getCursor(state);
  for (let r = cursor.next(); !r.done && total < 5000; r = cursor.next()) {
    total++;
    if (r.value.from <= from) current = total;
  }
  if (total === 0) return $localize`:@@editor.find.noMatches:No matches`;
  return `${Math.max(current, 1)} / ${total}`;
}

/** Shows the match count inside the search panel. */
const matchCounter = ViewPlugin.fromClass(
  class {
    constructor(private readonly view: EditorView) {
      this.sync();
    }
    update(): void {
      this.sync();
    }
    private sync(): void {
      const panel = this.view.dom.querySelector<HTMLElement>(".cm-search");
      if (!panel) return;
      let label = panel.querySelector<HTMLElement>(".cm-search-count");
      if (!label) {
        label = document.createElement("span");
        label.className = "cm-search-count";
        label.setAttribute("aria-live", "polite");
        panel.querySelector("[name=close]")?.before(label);
      }
      const text = matchCountLabel(this.view.state);
      if (label.textContent !== text) label.textContent = text;
    }
  },
);

/**
 * The German of the texts `@codemirror/search` shows and announces, keyed by its English phrase; `$`
 * stands for a number. A function: the translation is loaded after the modules (#1634).
 */
export function searchPhrases(): Record<string, string> {
  return {
    Find: $localize`:@@editor.search.find:Find`,
    Replace: $localize`:@@editor.search.replaceField:Replace`,
    next: $localize`:@@editor.search.next:next`,
    previous: $localize`:@@editor.search.previous:previous`,
    all: $localize`:@@editor.search.all:all`,
    "match case": $localize`:@@editor.search.matchCase:match case`,
    regexp: $localize`:@@editor.search.regexp:regexp`,
    "by word": $localize`:@@editor.search.byWord:by word`,
    replace: $localize`:@@editor.search.replace:replace`,
    "replace all": $localize`:@@editor.search.replaceAll:replace all`,
    close: $localize`:@@editor.search.close:close`,
    "current match": $localize`:@@editor.search.currentMatch:current match`,
    "on line": $localize`:@@editor.search.onLine:on line`,
    "replaced match on line $": $localize`:@@editor.search.replacedMatch:replaced match on line $`,
    "replaced $ matches": $localize`:@@editor.search.replacedMatches:replaced $ matches`,
    "Go to line": $localize`:@@editor.search.gotoLine:Go to line`,
    go: $localize`:@@editor.search.go:go`,
  };
}

export interface EditorHooks {
  onSave(): void;
  onBlur(): void;
  /** A click opens a link; `newTab` when ⌘/Ctrl is held. */
  onLink(link: EditorLink, newTab: boolean): void;
  /**
   * Whether a click without ⌘/Ctrl at `pos` opens the link there (live preview, line not being
   * edited). Absent: only ⌘/Ctrl+click opens.
   */
  opensOnPlainClick?(state: EditorState, pos: number): boolean;
  /** The pointer is on a `[[wikilink]]` (`value` as above, `anchor` its place on screen) or left it (null). */
  onWikilinkHover?(
    hover: {
      value: string;
      anchor: { left: number; top: number; bottom: number };
      modifier: boolean;
    } | null,
  ): void;
  /** Vault data for the `[[` and `#` completion; without it the editor does not complete. */
  completion?: CompletionData;
}

/** The link under the pointer that this click or hover opens, or null. */
function clickableLink(
  state: EditorState,
  line: { from: number; text: string },
  pos: number,
  hooks: EditorHooks,
  event: MouseEvent,
): EditorLink | null {
  const modifier = event.metaKey || event.ctrlKey;
  if (!modifier && !hooks.opensOnPlainClick?.(state, pos)) return null;
  if (inCode(state, pos)) return null;
  const link = linkAt(line.text, pos - line.from);
  if (link && link.kind !== "wikilink") {
    // Same-note anchors and unsafe schemes open nothing: the click stays an edit.
    const kind = classifyHref(link.target).kind;
    if (kind === "anchor" || kind === "none") return null;
  }
  return link;
}

/**
 * On Android the keyboard makes the window lower (#1532) and nothing scrolls the caret along: the editor
 * with the focus does.
 */
const caretAboveKeyboard = ViewPlugin.define((view) => {
  if (detectPlatform(navigator.userAgent) !== "android") return {};
  let height = window.innerHeight;
  const onResize = () => {
    const lower = window.innerHeight < height;
    height = window.innerHeight;
    if (!lower || !view.hasFocus) return;
    view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head) });
  };
  window.addEventListener("resize", onResize);
  return { destroy: () => window.removeEventListener("resize", onResize) };
});

/**
 * Escape, then Tab leaves the editor. CodeMirror arms this only for an Escape no key binding takes; the one
 * that closes the completion or the find bar, or collapses a selection, has to count as well. The listener
 * is on the whole editor: the find bar is outside the text.
 */
const escapeArmsTab = ViewPlugin.define((view) => {
  const onKeydown = (event: KeyboardEvent) => {
    if (event.key === "Escape") view.setTabFocusMode(2000);
  };
  view.dom.addEventListener("keydown", onKeydown, true);
  return { destroy: () => view.dom.removeEventListener("keydown", onKeydown, true) };
});

/** The accessible name of the text field, so a screen reader says which note it holds. */
export function noteName(title: string): Extension {
  return EditorView.contentAttributes.of({
    "aria-label": $localize`:@@editor.content.label:Note ${title}:title:`,
  });
}

/** Extensions that do not depend on the theme. */
export function editorBehavior(hooks: EditorHooks): Extension[] {
  return [
    history(),
    keymap.of([
      {
        key: "Mod-s",
        preventDefault: true,
        run: () => {
          hooks.onSave();
          return true;
        },
      },
      { key: "Mod-f", run: findCommand, preventDefault: true },
      { key: "Mod-Alt-f", run: replaceCommand, preventDefault: true },
      { key: "Tab", run: indentLines, shift: outdentLines },
      ...searchKeymap,
      ...defaultKeymap,
      ...historyKeymap,
    ]),
    escapeArmsTab,
    markdown(),
    drawSelection(),
    search({ top: true }),
    EditorState.phrases.of(searchPhrases()),
    matchCounter,
    EditorView.lineWrapping,
    markdownStyling,
    caretAboveKeyboard,
    ...(hooks.completion ? [completionExtension(hooks.completion)] : []),
    EditorView.domEventHandlers({
      blur: () => {
        hooks.onBlur();
      },
      mousemove(event, view) {
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
        const line = pos === null ? null : view.state.doc.lineAt(pos);
        const link =
          line && pos !== null ? clickableLink(view.state, line, pos, hooks, event) : null;
        // The pointer shows a link only where a click opens it.
        view.contentDOM.style.cursor = link ? "pointer" : "";
        if (!hooks.onWikilinkHover) return false;
        const token = line && pos !== null ? tokenAt(line.text, pos - line.from, "wikilink") : null;
        const start = line && token ? view.coordsAtPos(line.from + token.from) : null;
        hooks.onWikilinkHover(
          token && start
            ? { value: token.value, anchor: start, modifier: event.metaKey || event.ctrlKey }
            : null,
        );
        return false;
      },
      mouseleave() {
        hooks.onWikilinkHover?.(null);
        return false;
      },
      mousedown(event, view) {
        if (event.button !== 0 || event.shiftKey || event.altKey) return false;
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (pos === null) return false;
        const line = view.state.doc.lineAt(pos);
        const link = clickableLink(view.state, line, pos, hooks, event);
        if (!link) return false;
        event.preventDefault();
        hooks.onLink(link, event.metaKey || event.ctrlKey);
        return true;
      },
    }),
  ];
}
