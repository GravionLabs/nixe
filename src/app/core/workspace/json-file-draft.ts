import { computed, signal } from "@angular/core";

import { errorDetail } from "../i18n/command-error";
import type { ConfigDiagnostic } from "./vault-config-text";
import { firstFault } from "./vault-config-text";

/**
 * The draft of a JSON file that the app edits as a whole (#1091, #1243): saved only without
 * faults and only over the file as it was read, so a change on disk (Git pull, an agent, another
 * editor) shows as a conflict and is never overwritten silently.
 */
export abstract class JsonFileDraft {
  /** The text in the editor, with unsaved edits; null until the file is read. */
  readonly text = signal<string | null>(null);
  /** What the editor was filled with; the text differs from it while there are unsaved edits. */
  private readonly loaded = signal<string | null>(null);
  /** The file as it was read (the text a write replaces); null when there is none. */
  private disk: string | null = null;
  /** The file exists; the first save creates it otherwise. */
  readonly exists = signal(true);
  /** The text of the file that differs from the one the editor started from; null without a conflict. */
  readonly conflict = signal<string | null>(null);
  /** Why the last read or save failed; null after one that worked. */
  readonly failure = signal<string | null>(null);
  readonly saving = signal(false);
  /** A read of the file for the editor is running. */
  readonly reading = signal(false);
  /** Counts the texts put into the editor from outside (a read, a reload, a save). */
  readonly revision = signal(0);

  readonly dirty = computed(() => this.text() !== this.loaded());

  protected abstract readFile(): Promise<{ text: string; exists: boolean }>;
  /** The faults of `text` at their places. */
  protected abstract diagnose(text: string): Promise<ConfigDiagnostic[]>;
  /** Writes `text` over `expected`; rejects with `changed-on-disk` when the file differs. */
  protected abstract writeFile(text: string, expected: string | null): Promise<unknown>;
  /** What to say when a read failed, with the text of the core as detail. */
  protected abstract readFailure(detail: string): string;
  protected abstract writeFailure(detail: string): string;
  /** After a write that worked. */
  protected abstract saved(): Promise<void>;

  /** Whether there is a file to look at. */
  protected available(): boolean {
    return true;
  }

  /** Drops the draft. */
  protected forget(): void {
    this.text.set(null);
    this.loaded.set(null);
    this.disk = null;
    this.conflict.set(null);
    this.failure.set(null);
  }

  /** Reads the file for the editor unless a draft is open already. */
  async open(): Promise<void> {
    if (this.text() !== null) {
      await this.checkDisk();
      return;
    }
    await this.reload();
  }

  /** Reads the file again and puts it into the editor; unsaved edits are discarded. */
  async reload(): Promise<void> {
    this.reading.set(true);
    try {
      const read = await this.readFile();
      this.fill(read.text, read.exists);
      this.failure.set(null);
    } catch (err) {
      this.failure.set(this.readFailure(errorDetail(err)));
    } finally {
      this.reading.set(false);
    }
  }

  private fill(text: string, exists: boolean): void {
    this.disk = exists ? text : null;
    this.exists.set(exists);
    this.loaded.set(text);
    this.text.set(text);
    this.conflict.set(null);
    this.revision.update((n) => n + 1);
  }

  /** The editor changed the text. */
  edit(text: string): void {
    this.text.set(text);
  }

  /** Looks whether the file changed since it was read; a difference is a conflict. */
  async checkDisk(): Promise<void> {
    if (this.text() === null || this.saving() || !this.available()) return;
    try {
      const read = await this.readFile();
      const now = read.exists ? read.text : null;
      if (now === this.disk) {
        this.conflict.set(null);
      } else if (!this.dirty()) {
        // Nothing is typed: the file shows as it is now.
        this.fill(read.text, read.exists);
      } else {
        this.conflict.set(read.text);
      }
    } catch {
      // The editor keeps what it has; a save finds out.
    }
  }

  /** Takes the version on disk as the one the next save replaces; the edits stay. */
  keepMine(): void {
    if (this.conflict() === null) return;
    void this.readFile()
      .then((read) => {
        this.disk = read.exists ? read.text : null;
        this.exists.set(read.exists);
        this.conflict.set(null);
      })
      .catch((err: unknown) => this.failure.set(this.readFailure(errorDetail(err))));
  }

  /**
   * Saves the text. A text with faults is not saved and the failure names the first one; so is a
   * file that changed on disk. Returns whether the file was written.
   */
  async save(): Promise<boolean> {
    const text = this.text();
    if (text === null || this.saving()) return false;
    this.saving.set(true);
    try {
      const first = firstFault(text, await this.diagnose(text));
      if (first) {
        this.failure.set(
          $localize`:@@vaultConfig.error.fault:Not saved. Line ${first.line}:line:: ${first.message}:message:`,
        );
        return false;
      }
      try {
        await this.writeFile(text, this.disk);
      } catch (err) {
        const detail = errorDetail(err);
        if (detail.includes("changed-on-disk")) {
          this.failure.set(null);
          this.conflict.set((await this.readFile()).text);
        } else {
          this.failure.set(this.writeFailure(detail));
        }
        return false;
      }
      this.failure.set(null);
      // The editor shows the file as it was written.
      const read = await this.readFile();
      this.fill(read.text, read.exists);
      await this.saved();
      return true;
    } finally {
      this.saving.set(false);
    }
  }
}
