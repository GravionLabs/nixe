import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { StreamLanguage, defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { linter } from "@codemirror/lint";
import type { Compartment, Extension } from "@codemirror/state";
import { EditorState } from "@codemirror/state";
import { EditorView, drawSelection, keymap } from "@codemirror/view";

import type { ConfigDiagnostic } from "../../core/workspace/vault-config-text";
import { editorTheme } from "../editor/editor-extensions";

/** The pause after typing before the text is checked. */
const LINT_DELAY_MS = 400;

/** JSON as a stream language: strings (keys are marked by their colon), numbers and the keywords. */
const json = StreamLanguage.define<{ key: boolean }>({
  startState: () => ({ key: false }),
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/))
      return stream.match(/^\s*:/, false) ? "propertyName" : "string";
    if (stream.match(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/)) return "number";
    if (stream.match(/^(?:true|false|null)\b/)) return "atom";
    stream.next();
    return "punctuation";
  },
});

/** JSON is code: the monospace font of the app, and the full width of the tab. */
const codeTheme = EditorView.theme({
  "&.cm-editor .cm-scroller": { fontFamily: "var(--nixe-font-mono)" },
  "&.cm-editor .cm-content": { maxWidth: "none", margin: "0", padding: "var(--h-space-3)" },
});

/** The theme of a JSON editor, for its compartment. */
export function jsonTheme(dark: boolean, zoom: number): Extension {
  return [editorTheme(dark, zoom), codeTheme];
}

export interface JsonEditorOptions {
  parent: HTMLElement;
  text: string;
  ariaLabel: string;
  /** Holds the theme (`jsonTheme`), so it can follow the settings. */
  theme: Compartment;
  initialTheme: Extension;
  changed: (text: string) => void;
  /** `Mod+S`. */
  save: () => void;
  /** The faults of the text, marked at their places while typing. */
  diagnose: (text: string) => Promise<ConfigDiagnostic[]>;
  extensions?: Extension[];
}

/** The code editor for a JSON file of the app (#1091, #1243). */
export function createJsonEditor(options: JsonEditorOptions): EditorView {
  return new EditorView({
    parent: options.parent,
    state: EditorState.create({
      doc: options.text,
      extensions: [
        history(),
        keymap.of([
          {
            key: "Mod-s",
            preventDefault: true,
            run: () => {
              options.save();
              return true;
            },
          },
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        drawSelection(),
        json,
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ "aria-label": options.ariaLabel }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) options.changed(update.state.doc.toString());
        }),
        linter(
          async (view) =>
            (await options.diagnose(view.state.doc.toString())).map((d) => ({
              from: d.from,
              to: Math.max(d.to, d.from),
              severity: d.severity,
              message: d.message,
            })),
          { delay: LINT_DELAY_MS },
        ),
        options.theme.of(options.initialTheme),
        options.extensions ?? [],
      ],
    }),
  });
}
