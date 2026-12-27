import { signal } from "@angular/core";
import type { WritableSignal } from "@angular/core";

import type { NoteEditService } from "../../core/file/note-edit.service";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { joinPath } from "../../core/markdown/paths";
import type { PropertyChange } from "../../core/markdown/property-change";
import { editKey } from "./base-rows";
import type { CellEdit, Edited } from "./base-rows";
import { baseText } from "./base-texts";

/** The cells edited in the table, written into their notes. */
export class BaseCellEdits {
  /** By `editKey`. */
  readonly edited = signal<ReadonlyMap<string, Edited>>(new Map());

  constructor(
    private readonly vaultRoot: () => string | null,
    private readonly notes: NoteEditService,
    private readonly notice: WritableSignal<string | null>,
    /** A kept answer may hold a value from before an edit. */
    private readonly forget: () => void,
  ) {}

  /** Another file is shown: nothing of the edits of the one before applies to it. */
  clear(): void {
    this.edited.set(new Map());
  }

  /** A new result holds the stored values; those still being written stay as edited. */
  dropWritten(): void {
    this.edited.update((edited) => new Map([...edited].filter(([, e]) => e.pending > 0)));
  }

  /**
   * Writes an edited cell into its note. The new value shows at once; when it cannot be stored,
   * the old one comes back with the reason.
   */
  async edit(path: string, cell: CellEdit, change: PropertyChange): Promise<void> {
    const root = this.vaultRoot();
    if (!root) return;
    const key = editKey(path, cell.property);
    const before = this.edited().get(key);
    this.set(key, { value: change(cell.value), pending: (before?.pending ?? 0) + 1 });
    this.forget();
    try {
      const value = await this.notes.editProperty(joinPath(root, path), cell.property, change);
      const now = this.edited().get(key);
      if (!now) return;
      // A later edit of the cell is still being written: its value stays.
      const pending = now.pending - 1;
      this.set(key, { value: pending ? now.value : value, pending });
    } catch (err) {
      const now = this.edited().get(key);
      if (now && now.pending > 1) this.set(key, { ...now, pending: now.pending - 1 });
      else this.set(key, before && !before.pending ? before : null);
      const reason = commandErrorMessage(err);
      const message = baseText.cellFailed(cell.label, reason);
      console.error(message);
      // The tab may be another one by now: the notice goes to the app.
      this.notice.set(message);
    } finally {
      this.forget();
    }
  }

  private set(key: string, value: Edited | null): void {
    this.edited.update((edited) => {
      const next = new Map(edited);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    });
  }
}
