import type { OnDestroy } from "@angular/core";
import { Component, ElementRef, afterNextRender, effect, inject, signal } from "@angular/core";
import { Compartment } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { HxButton, HxMessage, HxSkeleton, HxToolbar, hxShortcut } from "@gravionlabs/helix-ui";

import { changedRange } from "../../core/editor/editor-core";
import { SettingsService } from "../../core/settings/settings.service";
import { CURRENT_TAB } from "../../core/tabs/tabs.service";
import { VaultProfileEditService } from "../../core/workspace/vault-profile-edit.service";
import { firstFault } from "../../core/workspace/vault-config-text";
import { EditConflictComponent } from "./edit-conflict.component";
import { createJsonEditor, jsonTheme } from "./json-editor";

/**
 * `profile.json` of an own vault profile in the JSON editor (#1243). The text and its saving belong
 * to the draft of `VaultProfileEditService`. Nothing watches the folder of the profiles, so the
 * file is looked at again when the window gets the focus.
 */
@Component({
  selector: "app-profile-editor",
  imports: [EditConflictComponent, HxButton, HxMessage, HxSkeleton, HxToolbar],
  templateUrl: "./profile-editor.component.html",
  styleUrls: ["./config-editor.component.css", "./profile-editor.component.css"],
  host: { "(window:focus)": "draft.checkDisk()" },
})
export class ProfileEditorComponent implements OnDestroy {
  protected readonly draft = inject(VaultProfileEditService).draft(
    inject(CURRENT_TAB).profile() ?? "",
  );
  private readonly settings = inject(SettingsService);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly theme = new Compartment();
  private view: EditorView | undefined;
  protected readonly saveShortcut = hxShortcut("Mod+S");
  /** The first fault of the text, shown below the editor; null when there is none. */
  protected readonly problem = signal<{ line: number; message: string } | null>(null);

  constructor() {
    void this.draft.open();
    afterNextRender(() => {
      const parent = this.element.nativeElement.querySelector<HTMLElement>(".host");
      if (!parent) return;
      this.view = createJsonEditor({
        parent,
        text: this.draft.text() ?? "",
        ariaLabel: $localize`:@@vaultProfiles.edit.json.aria:JSON of profile.json`,
        theme: this.theme,
        initialTheme: jsonTheme(this.settings.dark(), this.settings.zoom()),
        changed: (text) => this.draft.edit(text),
        save: () => this.save(),
        diagnose: async (text) => {
          const found = await this.draft.diagnose(text);
          this.problem.set(firstFault(text, found));
          return found;
        },
      });
    });
    // A read, a reload or a save puts the text of the file into the editor.
    effect(() => {
      this.draft.revision();
      const text = this.draft.text();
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

  protected save(): void {
    void this.draft.save();
  }

  ngOnDestroy(): void {
    this.view?.destroy();
    this.view = undefined;
  }
}
