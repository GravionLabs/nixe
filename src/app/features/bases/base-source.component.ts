import type { OnDestroy } from "@angular/core";
import { Component, ElementRef, afterNextRender, effect, inject, signal } from "@angular/core";
import { autocompletion } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { linter } from "@codemirror/lint";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, drawSelection, keymap } from "@codemirror/view";

import { HxMessage } from "@gravionlabs/helix-ui";

import { BaseSourceService } from "../../core/editor/base-source.service";
import { changedRange } from "../../core/editor/editor-core";
import { indexBackend } from "../../core/file/backend-index";
import { SettingsService } from "../../core/settings/settings.service";
import { editorTheme } from "../editor/editor-extensions";
import { baseCompletionSource, baseDiagnostics, toLintDiagnostics } from "./base-completion";

/** The pause after typing before the YAML is checked. */
const LINT_DELAY_MS = 400;

/** The problem shown in the line below the editor. */
interface Problem {
  line: number;
  severity: "error" | "warning";
  message: string;
}

/**
 * The YAML of a `.base` file in an editor (#668) that completes names and marks errors while
 * typing (#1021). The text and its saving belong to the `BaseSourceService` of the tab.
 */
@Component({
  selector: "app-base-source",
  imports: [HxMessage],
  templateUrl: "./base-source.component.html",
  styleUrl: "./base-source.component.css",
})
export class BaseSourceComponent implements OnDestroy {
  private readonly source = inject(BaseSourceService);
  private readonly settings = inject(SettingsService);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly theme = new Compartment();
  private view: EditorView | undefined;
  /** The property names of the vault, for the completion. */
  private properties: string[] = [];
  /** The first problem of the text (an error before a warning); null when there is none. */
  protected readonly problem = signal<Problem | null>(null);

  constructor() {
    afterNextRender(() => {
      const host = this.element.nativeElement.querySelector<HTMLElement>(".host");
      if (host) this.create(host);
    });
    // A reload puts the text on disk into the editor.
    effect(() => {
      const text = this.source.text();
      const view = this.view;
      if (!view || text === null) return;
      const range = changedRange(view.state.doc.toString(), text);
      if (range) view.dispatch({ changes: range });
    });
    effect(() => {
      const theme = editorTheme(this.settings.dark(), this.settings.zoom());
      this.view?.dispatch({ effects: this.theme.reconfigure([theme, yamlTheme]) });
    });
  }

  private create(host: HTMLElement): void {
    indexBackend
      .properties()
      .then((found) => (this.properties = found.map((p) => p.name)))
      .catch(() => undefined);
    this.view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: this.source.text() ?? "",
        extensions: [
          history(),
          keymap.of([
            {
              key: "Mod-s",
              preventDefault: true,
              run: () => {
                void this.source.flush();
                return true;
              },
            },
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          drawSelection(),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": "YAML of the base" }),
          EditorView.domEventHandlers({ blur: () => void this.source.flush() }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) this.source.change(update.state.doc.toString());
          }),
          autocompletion({ override: [baseCompletionSource(() => this.properties)] }),
          linter((view) => this.lint(view), { delay: LINT_DELAY_MS }),
          this.theme.of([editorTheme(this.settings.dark(), this.settings.zoom()), yamlTheme]),
        ],
      }),
    });
    this.view.focus();
  }

  private lint(view: EditorView) {
    const found = baseDiagnostics(view.state.doc.toString());
    const first = found.find((d) => d.severity === "error") ?? found[0];
    this.problem.set(
      first
        ? {
            line: view.state.doc.lineAt(first.from).number,
            severity: first.severity,
            message: first.message,
          }
        : null,
    );
    return toLintDiagnostics(found);
  }

  ngOnDestroy(): void {
    this.view?.destroy();
    this.view = undefined;
  }
}

/**
 * YAML is code: the monospace font of the app, and the full width of the tab. `&.cm-editor` outranks
 * the same selectors of the note theme.
 */
const yamlTheme = EditorView.theme({
  "&.cm-editor .cm-scroller": { fontFamily: "var(--nixe-font-mono)" },
  "&.cm-editor .cm-content": { maxWidth: "none", margin: "0", padding: "var(--h-space-3)" },
});
