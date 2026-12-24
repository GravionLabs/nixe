import { Component, computed, inject, output } from "@angular/core";

import { EditorService } from "../../core/editor/editor.service";
import { DocumentService } from "../../core/file/document.service";
import { OutlineService } from "../../core/outline/outline.service";
import { scriptOfPath } from "../../core/scripts/scripts-core";
import { ScriptsService } from "../../core/scripts/scripts.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { PropertiesComponent } from "./properties.component";
import { commandErrorMessage } from "../../core/i18n/command-error";

/**
 * Right-hand panel: the properties of the note in the active tab, edited with the inputs of the
 * properties block (#376). It follows the text of the editor, so unsaved edits show; a change goes
 * into the editor as one undoable edit, and into the file when the note is not being edited.
 */
@Component({
  selector: "app-properties-panel",
  templateUrl: "./properties-panel.component.html",
  styleUrl: "./properties-panel.component.css",
  imports: [PropertiesComponent],
})
export class PropertiesPanelComponent {
  private readonly doc = inject(DocumentService);
  private readonly editor = inject(EditorService);
  private readonly outline = inject(OutlineService);

  private readonly scripts = inject(ScriptsService);
  private readonly workspace = inject(WorkspaceService);

  readonly failed = output<string>();

  /** The problems of the script the note is; null for every other note, and on iOS. */
  protected readonly scriptIssues = computed(() => {
    if (!this.scripts.supported) return null;
    const file = scriptOfPath(this.workspace.vaultRoot(), this.doc.path());
    if (file === null) return null;
    return this.scripts.scripts().find((s) => s.file === file)?.issues ?? [];
  });

  protected readonly text = computed(() => this.outline.editorText() ?? this.doc.content());

  /** `shown`: the text the panel showed when the change was made. */
  protected async apply(next: string, shown: string): Promise<void> {
    const handle = this.editor.editing() ? this.editor.handle : null;
    if (handle?.applyText) {
      handle.applyText(next);
      return;
    }
    const path = this.doc.path();
    if (!path) return;
    try {
      // Only over the text the panel shows: a change made meanwhile stays.
      await this.doc.writeOver(path, shown, next);
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }
}
