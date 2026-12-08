import type { OnDestroy } from "@angular/core";
import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
} from "@angular/core";
import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { autocompletion } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { StreamLanguage, defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Diagnostic } from "@codemirror/lint";
import { linter } from "@codemirror/lint";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, drawSelection, keymap } from "@codemirror/view";
import { HxButton, HxMessage, HxSelectButton, hxShortcut } from "@gravionlabs/helix-ui";

import { changedRange } from "../../core/editor/editor-core";
import { backend } from "../../core/file/backend";
import { SettingsService } from "../../core/settings/settings.service";
import { FolderRolesService } from "../../core/workspace/folder-roles.service";
import { VaultConfigEditService } from "../../core/workspace/vault-config-edit.service";
import {
  configCompletions,
  configDiagnostics,
  firstFault,
} from "../../core/workspace/vault-config-text";
import { editorTheme } from "../editor/editor-extensions";
import { ConfigRolesComponent } from "./config-roles.component";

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

/** The problem shown in the line below the editor. */
interface Problem {
  line: number;
  message: string;
}

type Mode = "form" | "json";

/**
 * `.nixe/config.json` of the open vault: its roles and fields in a form (#1094, #1240), or the whole
 * file as JSON in the code editor of the app (#1091), where faults are marked at their place while typing
 * and known keys and the standard roles are completed. A save goes through the config writer of the
 * core. The text and its saving belong to `VaultConfigEditService`.
 */
@Component({
  selector: "app-config-editor",
  imports: [ConfigRolesComponent, HxButton, HxMessage, HxSelectButton],
  templateUrl: "./config-editor.component.html",
  styleUrl: "./config-editor.component.css",
})
export class ConfigEditorComponent implements OnDestroy {
  protected readonly edit = inject(VaultConfigEditService);
  private readonly settings = inject(SettingsService);
  private readonly roles = inject(FolderRolesService);
  /** The roles of the saved file whose folder does not exist. */
  protected readonly missing = computed(() => this.roles.roles().filter((r) => r.missing));
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly theme = new Compartment();
  private view: EditorView | undefined;
  private readonly injector = inject(Injector);
  protected readonly saveShortcut = hxShortcut("Mod+S");
  protected readonly mode = signal<Mode>("form");
  protected readonly modes = [
    { value: "form", label: $localize`:@@vaultConfig.mode.form:Form` },
    { value: "json", label: "JSON" },
  ];
  /** The first fault of the text, shown below the editor; null when there is none. */
  protected readonly problem = signal<Problem | null>(null);

  constructor() {
    void this.edit.open();
    afterNextRender(() => {
      const host = this.element.nativeElement.querySelector<HTMLElement>(".host");
      if (host) this.create(host);
    });
    // A read, a reload or a save puts the text of the file into the editor.
    effect(() => {
      this.edit.revision();
      const text = this.edit.text();
      const view = this.view;
      if (!view || text === null) return;
      const range = changedRange(view.state.doc.toString(), text);
      if (range) view.dispatch({ changes: range });
    });
    effect(() => {
      const theme = editorTheme(this.settings.dark(), this.settings.zoom());
      this.view?.dispatch({ effects: this.theme.reconfigure([theme, codeTheme]) });
    });
  }

  private create(host: HTMLElement): void {
    this.view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: this.edit.text() ?? "",
        extensions: [
          history(),
          keymap.of([
            {
              key: "Mod-s",
              preventDefault: true,
              run: () => {
                void this.edit.save();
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
          EditorView.contentAttributes.of({ "aria-label": "JSON of .nixe/config.json" }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) this.edit.edit(update.state.doc.toString());
          }),
          autocompletion({ override: [completionSource] }),
          linter((view) => this.lint(view), { delay: LINT_DELAY_MS }),
          this.theme.of([editorTheme(this.settings.dark(), this.settings.zoom()), codeTheme]),
        ],
      }),
    });
  }

  protected show(mode: unknown): void {
    this.mode.set(mode === "json" ? "json" : "form");
    if (mode === "json") afterNextRender(() => this.view?.focus(), { injector: this.injector });
  }

  /** `Mod+S` in the form; the code editor has its own key for it. */
  protected saveKey(event: KeyboardEvent): void {
    if (!this.saveShortcut.matches(event)) return;
    event.preventDefault();
    event.stopPropagation();
    this.save();
  }

  /** The syntax, the schema and the rules of the core, as marks in the text. */
  private async lint(view: EditorView): Promise<Diagnostic[]> {
    const text = view.state.doc.toString();
    const faults = await backend.validateVaultConfig(text).catch(() => []);
    const found = configDiagnostics(text, faults);
    const first = firstFault(text, found);
    this.problem.set(first);
    return found.map((d) => ({
      from: d.from,
      to: Math.max(d.to, d.from),
      severity: d.severity,
      message: d.message,
    }));
  }

  protected save(): void {
    void this.edit.save();
  }

  ngOnDestroy(): void {
    this.view?.destroy();
    this.view = undefined;
  }
}

function completionSource(context: CompletionContext): CompletionResult | null {
  const result = configCompletions(context.state.doc.toString(), context.pos);
  if (!result) return null;
  return {
    from: result.from,
    options: result.options.map((label) => ({ label, type: "property" })),
    validFor: /^[\w-]*$/,
  };
}

/** JSON is code: the monospace font of the app, and the full width of the tab. */
const codeTheme = EditorView.theme({
  "&.cm-editor .cm-scroller": { fontFamily: "var(--nixe-font-mono)" },
  "&.cm-editor .cm-content": { maxWidth: "none", margin: "0", padding: "var(--h-space-3)" },
});
