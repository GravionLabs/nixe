import { Injectable, inject, signal } from "@angular/core";

import { backend } from "../file/backend";
import type { Done, TagRenamed } from "../file/backend";
import { commandErrorMessage } from "../i18n/command-error";
import { pluralForm } from "../i18n/ui-locale";
import { IndexService } from "../index/index.service";
import { basename, joinPath } from "../markdown/paths";
import { TabsService } from "../tabs/tabs.service";
import { VaultUndoService } from "../workspace/vault-undo.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { TagsService } from "./tags.service";

/** What the message after a rename says: the changed notes, and the skipped ones by name. */
export function describeTagRename(from: string, to: string, done: TagRenamed): string {
  const changed =
    pluralForm(done.notes) === "one"
      ? $localize`:@@tags.renamed.one:Renamed the tag “${from}:from:” to “${to}:to:” in 1 note.`
      : $localize`:@@tags.renamed.other:Renamed the tag “${from}:from:” to “${to}:to:” in ${done.notes}:count: notes.`;
  if (done.skipped.length === 0) return changed;
  const names = done.skipped.map((note) => note.path).join(", ");
  return pluralForm(done.skipped.length) === "one"
    ? $localize`:@@tags.renamed.skipped.one:${changed}:changed: 1 note was skipped: ${names}:names:`
    : $localize`:@@tags.renamed.skipped.other:${changed}:changed: ${done.skipped.length}:count: notes were skipped: ${names}:names:`;
}

/** Renames a tag in the whole vault (#2109), one rename at a time; the only caller of `rename_tag`. */
@Injectable({ providedIn: "root" })
export class TagRenameService {
  private readonly workspace = inject(WorkspaceService);
  private readonly tabs = inject(TabsService);
  private readonly index = inject(IndexService);
  private readonly undo = inject(VaultUndoService);
  private readonly tags = inject(TagsService);

  /** A rename is running. */
  readonly busy = signal(false);

  /**
   * Renames `from` to `to` and tells the result with a message that offers Undo. Returns null, or
   * why nothing was renamed. While another rename runs it does nothing.
   */
  async rename(from: string, to: string): Promise<string | null> {
    const root = this.workspace.vaultRoot();
    if (root === null || this.busy()) return null;
    this.busy.set(true);
    try {
      const unsaved = await this.saveNotes();
      // The command acts on the vault that is open now: it must still be the one that was asked for.
      if (this.workspace.vaultRoot() !== root) return null;
      if (unsaved !== null)
        return $localize`:@@tags.rename.unsaved:The open note “${basename(unsaved)}:note:” could not be saved, so the tag was not renamed.`;
      let done: Done<TagRenamed>;
      try {
        done = await backend.renameTag(from, to, this.undo.author());
      } catch (err) {
        return this.workspace.vaultRoot() === root ? commandErrorMessage(err) : null;
      }
      if (this.workspace.vaultRoot() === root) await this.finish(root, from, to, done);
      return null;
    } finally {
      this.busy.set(false);
    }
  }

  /** Writes the text of every open note; the path of one that could not be written, else null. */
  private async saveNotes(): Promise<string | null> {
    for (const { doc, editor } of this.tabs.allTabs()) {
      const path = doc.path();
      if (path === null) continue;
      try {
        await editor.settling;
        await editor.handle?.flush();
      } catch {
        return path;
      }
      // `flush` swallows a failed write and writes nothing while a conflict is open.
      if (editor.unsaved() || editor.handle?.dirty()) return path;
    }
    return null;
  }

  private async finish(
    root: string,
    from: string,
    to: string,
    { value, operation }: Done<TagRenamed>,
  ): Promise<void> {
    if (value.notes > 0) {
      this.tags.follow(from, to);
      await this.show(root, value.paths);
      if (this.workspace.vaultRoot() !== root) return;
    }
    for (const { path, reason } of value.skipped)
      console.warn(`rename of the tag ${from}: ${path} was skipped: ${reason}`);
    this.undo.notice.set({
      text: describeTagRename(from, to, value),
      undo: operation !== null,
      error: false,
      sticky: value.skipped.length > 0,
      ...(operation && { run: () => this.takeBack(root, operation.id, value.paths) }),
    });
  }

  private async takeBack(root: string, id: string, paths: readonly string[]): Promise<void> {
    const undone = await this.undo.undo(id);
    if (undone && this.workspace.vaultRoot() === root) await this.show(root, paths);
  }

  /**
   * Shows what is on disk now. The rename is done: a part that cannot be read again must not look
   * like a failed rename. Every tab of a changed note takes the text, also one with an editor, which
   * `DocumentService.reload` does not reach.
   */
  private async show(root: string, paths: readonly string[]): Promise<void> {
    await this.workspace.reloadTree().catch((err) => console.warn("file tree not reloaded", err));
    if (this.workspace.vaultRoot() !== root) return;
    for (const path of paths) await this.tabs.onExternalChange(joinPath(root, path));
    // The index follows the watcher; without one it has to read the vault again.
    if (this.index.status().unwatched)
      await backend
        .indexStart(root)
        .catch((err) => console.warn("the index was not started again", err));
    else await this.tags.refresh();
  }
}
