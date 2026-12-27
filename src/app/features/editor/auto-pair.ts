import { closeBrackets, closeBracketsKeymap, insertBracket } from "@codemirror/autocomplete";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState, Prec } from "@codemirror/state";
import type { Extension, SelectionRange } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";

import { detectPlatform } from "../../core/appearance/appearance-core";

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
function pairInput(
  enabled: () => boolean,
  view: EditorView,
  from: number,
  to: number,
  text: string,
): boolean {
  const { state } = view;
  const main = state.selection.main;
  // As `closeBrackets` decides it: Android keeps a composition open while a word is typed.
  const composing =
    detectPlatform(navigator.userAgent) === "android" ? view.composing : view.compositionStarted;
  if (!enabled() || composing || state.readOnly) return false;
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
 * Markdown mark. `enabled` is the setting, asked at every key, so a change applies to the open note.
 */
export function autoPair(enabled: () => boolean = () => true): Extension {
  return [
    // Highest: `closeBrackets` reads the first entry only, and a nested language (JavaScript in an
    // HTML `<script>` block) brings its own.
    Prec.highest(
      EditorState.languageData.of(() => [{ closeBrackets: { brackets: enabled() ? PAIRED : [] } }]),
    ),
    Prec.high(
      EditorView.inputHandler.of((view, from, to, text) =>
        pairInput(enabled, view, from, to, text),
      ),
    ),
    closeBrackets(),
    Prec.highest(keymap.of([...closeBracketsKeymap])),
  ];
}
