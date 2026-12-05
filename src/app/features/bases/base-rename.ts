import { signal } from "@angular/core";

import { commandErrorMessage } from "../../core/i18n/command-error";
import { basename } from "../../core/markdown/paths";

/** What renaming needs of the vault: the rename path of the file tree (`VaultOpsService`). */
export interface BaseRenamer {
  rename(path: string, typed: string): Promise<string>;
}

/** The name of a `.base` file as it is edited: without the extension. */
export function baseStem(path: string): string {
  return basename(path).replace(/\.base$/iu, "");
}

/**
 * The inline rename of a base (#969), shared by the tab and the Bases view: which entry is being
 * edited, why a name was refused, and the commit that goes through the rename of the file tree
 * (links and embeds are rewritten, the open tab follows). A refused name keeps the field open.
 */
export class BaseRename {
  /** Path of the base whose name is being edited; null when none. */
  readonly editing = signal<string | null>(null);
  /** Why the typed name was refused; null while it is not. */
  readonly error = signal<string | null>(null);
  private busy = false;

  constructor(private readonly renamer: () => BaseRenamer) {}

  begin(path: string): void {
    this.error.set(null);
    this.editing.set(path);
  }

  cancel(): void {
    this.error.set(null);
    this.editing.set(null);
  }

  /** Renames `path` to the typed name; true when the field can close. */
  async commit(path: string, typed: string): Promise<boolean> {
    if (this.busy || this.editing() !== path) return false;
    const stem = typed.trim().replace(/\.base$/iu, "");
    if (stem === baseStem(path)) {
      this.cancel();
      return true;
    }
    this.busy = true;
    try {
      if (!stem) throw new Error($localize`:@@base.rename.empty:The name cannot be empty.`);
      await this.renamer().rename(path, `${stem}.base`);
      this.cancel();
      return true;
    } catch (err) {
      this.error.set(commandErrorMessage(err));
      return false;
    } finally {
      this.busy = false;
    }
  }
}
