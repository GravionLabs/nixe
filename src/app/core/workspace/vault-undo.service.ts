import { Injectable, inject, signal } from "@angular/core";

import type { GitAuthor, VaultOperation } from "../file/backend";
import { backend } from "../file/backend";
import { EditorService } from "../editor/editor.service";
import { DocumentService } from "../file/document.service";
import { SettingsService } from "../settings/settings.service";
import { WorkspaceService } from "./workspace.service";
import { commandErrorMessage } from "../i18n/command-error";

/** A message for the toast; `undo` is set when the toast offers Undo. */
export interface UndoNotice {
  text: string;
  undo: boolean;
  error: boolean;
  /** The toast stays until it is closed: it names something the user has to look at. */
  sticky?: boolean;
  /** What Undo does when it is not the revert of the last Git operation, or of one it names. */
  run?: () => unknown;
}

/**
 * Undo of the last vault operation (#241). In a Git vault every rename, move, delete, merge and
 * extraction is one commit; `offer` takes the one the operation returned and raises the notice that
 * the app shows as a toast with Undo, `undo` reverts it.
 */
@Injectable({ providedIn: "root" })
export class VaultUndoService {
  private readonly settings = inject(SettingsService);
  private readonly workspace = inject(WorkspaceService);
  private readonly doc = inject(DocumentService);
  private readonly editor = inject(EditorService);

  /** Set to show a toast; the app clears it. */
  readonly notice = signal<UndoNotice | null>(null);

  /** The Git author of the settings for the commits of the operations. */
  author(): GitAuthor {
    return {
      name: this.settings.gitAuthorName().trim() || null,
      email: this.settings.gitAuthorEmail().trim() || null,
    };
  }

  /**
   * Offers Undo for `op`, the commit of the operation that just ran; nothing happens when it made
   * none (without Git, or a change to ignored files only).
   */
  offer(op: VaultOperation | null): void {
    if (!op) return;
    this.notice.set({ text: op.message, undo: true, error: false, run: () => this.undo(op.id) });
  }

  /**
   * Reverts the last operation, with `id` only while that one is the last; else, and on a
   * conflict, it is refused with a message and changes nothing.
   */
  async undo(id?: string): Promise<VaultOperation | null> {
    try {
      await this.editor.handle?.flush();
      const op = await backend.undoVaultOperation(this.author(), id);
      await this.workspace.reloadTree();
      if (this.doc.path()) await this.doc.reload().catch(() => this.doc.close());
      this.notice.set({
        text: $localize`:@@workspace.undo.done:Undone: ${op.message}:message:`,
        undo: false,
        error: false,
      });
      return op;
    } catch (e) {
      this.notice.set({ text: commandErrorMessage(e), undo: false, error: true });
      return null;
    }
  }
}
