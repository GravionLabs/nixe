import { signal } from "@angular/core";
import type { Signal, WritableSignal } from "@angular/core";

import type { BaseSourceService } from "../../core/editor/base-source.service";
import { backend } from "../../core/file/backend";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { basename, joinPath } from "../../core/markdown/paths";
import type { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { newNotePlan, newNoteText } from "./base-new-note";
import { typedYaml } from "./base-writer";

/** **New note** of the tab (#1019) and the name typed in the row of the created note. */
export class BaseNoteNaming {
  /** The note created from the base (#1019), relative to the vault, while its name is typed. */
  readonly naming = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  /** The note that may not show in the base, with the reason it is not known to. */
  readonly unmatched = signal<string | null>(null);
  private busy = false;

  constructor(
    private readonly file: () => string | null,
    private readonly vaultRoot: () => string | null,
    private readonly source: BaseSourceService | null,
    private readonly active: Signal<number | null>,
    private readonly ops: VaultOpsService,
    private readonly notice: WritableSignal<string | null>,
  ) {}

  /**
   * New note (#1019): a note in the folder and with the properties the filters of the base and of
   * the shown view ask for. Its name is typed in its row.
   */
  async create(): Promise<void> {
    const path = this.file();
    const root = this.vaultRoot();
    if (!this.source || path === null || !root) return;
    try {
      const text = (await typedYaml(this.source, path)) ?? (await backend.readTextFile(path));
      const plan = newNotePlan(text, this.active());
      const folder = plan.folder === null ? undefined : joinPath(root, plan.folder);
      const note = await this.ops.createNote(folder, { open: false });
      const front = newNoteText(plan.properties);
      if (front) await backend.replaceTextFile(note, "", front);
      const rel = note.slice(`${root.replace(/\/$/, "")}/`.length);
      this.error.set(null);
      this.naming.set(rel);
      this.unmatched.set(plan.partial ? rel : null);
    } catch (err) {
      this.notice.set(commandErrorMessage(err));
    }
  }

  /** Renames the new note to the typed name; true when the field can close. */
  async commit(rel: string, input: HTMLInputElement): Promise<boolean> {
    const root = this.vaultRoot();
    if (this.busy || this.naming() !== rel || !root) return false;
    const typed = input.value.trim();
    if (typed === basename(rel).replace(/\.md$/iu, "")) {
      this.naming.set(null);
      return true;
    }
    this.busy = true;
    try {
      if (!typed) throw new Error($localize`:@@base.newNote.empty:The name cannot be empty.`);
      const to = await this.ops.rename(joinPath(root, rel), typed);
      if (this.unmatched() === rel)
        this.unmatched.set(to.slice(`${root.replace(/\/$/, "")}/`.length));
      this.naming.set(null);
      return true;
    } catch (err) {
      this.error.set(commandErrorMessage(err));
      return false;
    } finally {
      this.busy = false;
    }
  }
}
