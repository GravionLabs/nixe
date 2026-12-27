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
import { Compartment } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { HxButton, HxMessage, HxSelectButton, hxShortcut } from "@gravionlabs/helix-ui";

import { changedRange } from "../../core/editor/editor-core";
import { backend } from "../../core/file/backend";
import { SettingsService } from "../../core/settings/settings.service";
import { FolderRolesService } from "../../core/workspace/folder-roles.service";
import { VaultConfigEditService } from "../../core/workspace/vault-config-edit.service";
import type { ConfigDiagnostic } from "../../core/workspace/vault-config-text";
import {
  configCompletions,
  configDiagnostics,
  firstFault,
} from "../../core/workspace/vault-config-text";
import { ConfigRolesComponent } from "./config-roles.component";
import { EditConflictComponent } from "./edit-conflict.component";
import { createJsonEditor, jsonTheme } from "./json-editor";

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
  imports: [ConfigRolesComponent, EditConflictComponent, HxButton, HxMessage, HxSelectButton],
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
      const theme = jsonTheme(this.settings.dark(), this.settings.zoom());
      this.view?.dispatch({ effects: this.theme.reconfigure(theme) });
    });
  }

  private create(host: HTMLElement): void {
    this.view = createJsonEditor({
      parent: host,
      text: this.edit.text() ?? "",
      ariaLabel: $localize`:@@vaultConfig.json.aria:JSON of .nixe/config.json`,
      theme: this.theme,
      initialTheme: jsonTheme(this.settings.dark(), this.settings.zoom()),
      changed: (text) => this.edit.edit(text),
      save: () => this.save(),
      diagnose: (text) => this.lint(text),
      extensions: [autocompletion({ override: [completionSource] })],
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

  /** The syntax, the schema and the rules of the core. */
  private async lint(text: string): Promise<ConfigDiagnostic[]> {
    const faults = await backend.validateVaultConfig(text).catch(() => []);
    const found = configDiagnostics(text, faults);
    this.problem.set(firstFault(text, found));
    return found;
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
