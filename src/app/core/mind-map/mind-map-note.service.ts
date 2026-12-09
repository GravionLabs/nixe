import { Injectable, inject } from "@angular/core";

import { backend, type MindMapNode } from "../file/backend";
import { commandErrorMessage } from "../i18n/command-error";
import { joinPath } from "../markdown/paths";
import { TabsService } from "../tabs/tabs.service";
import { uniqueName } from "../workspace/file-ops";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { mindMapNote, mindMapNoteStem } from "./mind-map-note";

/** *Save as note* of a mind map (#1235, docs/mind-map.md). */
@Injectable({ providedIn: "root" })
export class MindMapNoteService {
  private readonly workspace = inject(WorkspaceService);
  private readonly vaultOps = inject(VaultOpsService);
  private readonly tabs = inject(TabsService);

  /** Writes `tree` into a new note and opens it in a new tab; a failure shows a notice. */
  async save(topic: string, tree: MindMapNode): Promise<void> {
    let path: string;
    try {
      path = await this.write(topic, tree);
    } catch (err) {
      const message = commandErrorMessage(err);
      this.tabs.notice.set(
        $localize`:Shown when a mind map could not be saved as a note@@mindMap.save.failed:The mind map was not saved: ${message}:error:`,
      );
      return;
    }
    try {
      await this.workspace.reloadTree();
      await this.tabs.openInNewTab(path);
    } catch (err) {
      // The note is written: only showing it failed.
      this.tabs.notice.set(commandErrorMessage(err));
    }
  }

  private async write(topic: string, tree: MindMapNode): Promise<string> {
    const folder = await this.vaultOps.newNoteFolder();
    const vault = this.workspace.vaultRoot()!;
    // The vault root exists, and the backend refuses to create it (#899).
    if (folder !== vault) await backend.createDir(folder);
    // All files count: a name taken by a hidden file is taken too.
    const taken = await backend.listDir(folder, { hidden: [], showAll: true });
    const name = uniqueName(
      taken.map((entry) => entry.name),
      mindMapNoteStem(topic),
      ".md",
    );
    const path = joinPath(folder, name);
    const text = mindMapNote(
      tree,
      $localize`:Heading above the links of a saved mind map@@mindMap.note.heading:Notes`,
      { vault, note: path, files: await backend.listVaultFiles(vault) },
    );
    // Fails when the file exists, so nothing is ever overwritten.
    await backend.createFile(path);
    await backend.replaceTextFile(path, "", text);
    return path;
  }
}
