import { Injectable, computed, effect, inject, signal, untracked } from "@angular/core";

import { backend } from "../file/backend";
import { errorDetail } from "../i18n/command-error";
import { IndexService } from "../index/index.service";
import { SettingsPageService } from "../settings/settings-page.service";
import { configDiagnostics, firstFault } from "./vault-config-text";
import { VaultOpsService } from "./vault-ops.service";
import { WorkspaceService } from "./workspace.service";

/**
 * The editor of `.nixe/config.json` (#1091): the text of the file in a tab, saved as a whole by
 * the config writer of the core after it was validated. The draft lives here, so switching the tab
 * loses nothing; a save writes only over the file as it was read, so a change on disk (Git pull, an
 * agent) shows as a conflict and is never overwritten silently.
 */
@Injectable({ providedIn: "root" })
export class VaultConfigEditService {
  private readonly workspace = inject(WorkspaceService);
  private readonly index = inject(IndexService);
  private readonly ops = inject(VaultOpsService);
  private readonly settingsPage = inject(SettingsPageService);

  /** The text in the editor, with unsaved edits; null until the file is read. */
  readonly text = signal<string | null>(null);
  /** What the editor was filled with; the text differs from it while there are unsaved edits. */
  private readonly loaded = signal<string | null>(null);
  /** The file as it was read (the text a write replaces); null when the vault has none. */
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

  constructor() {
    // A vault of its own: nothing of the draft of the last one stays.
    let root = this.workspace.vaultRoot();
    effect(() => {
      const now = this.workspace.vaultRoot();
      if (now === root) return;
      root = now;
      untracked(() => this.forget());
    });
    // The index reports changes of the vault; the file may be one of them.
    effect(() => {
      this.index.revision();
      untracked(() => void this.checkDisk());
    });
  }

  private forget(): void {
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
      const read = await backend.readVaultConfig();
      this.fill(read.text, read.exists ? read.text : null, read.exists);
      this.failure.set(null);
    } catch (err) {
      this.failure.set(readFailure(err));
    } finally {
      this.reading.set(false);
    }
  }

  private fill(text: string, disk: string | null, exists: boolean): void {
    this.disk = disk;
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
    if (this.text() === null || this.saving() || !this.workspace.vaultRoot()) return;
    try {
      const read = await backend.readVaultConfig();
      const now = read.exists ? read.text : null;
      if (now === this.disk) {
        this.conflict.set(null);
      } else if (!this.dirty()) {
        // Nothing is typed: the file shows as it is now.
        this.fill(read.text, now, read.exists);
      } else {
        this.conflict.set(read.text);
      }
    } catch {
      // The editor keeps what it has; a save finds out.
    }
  }

  /** Takes the version on disk as the one the next save replaces; the edits stay. */
  keepMine(): void {
    const theirs = this.conflict();
    if (theirs === null) return;
    void backend
      .readVaultConfig()
      .then((read) => {
        this.disk = read.exists ? read.text : null;
        this.exists.set(read.exists);
        this.conflict.set(null);
      })
      .catch((err: unknown) => this.failure.set(readFailure(err)));
  }

  /**
   * Saves the text through the config writer. A text with faults is not saved and the failure names
   * the first one; so is a file that changed on disk. Returns whether the file was written.
   */
  async save(): Promise<boolean> {
    const text = this.text();
    if (text === null || this.saving()) return false;
    this.saving.set(true);
    try {
      const faults = await backend.validateVaultConfig(text).catch(() => []);
      const diagnostics = configDiagnostics(text, faults);
      const first = firstFault(text, diagnostics);
      if (first) {
        this.failure.set(
          $localize`:@@vaultConfig.error.fault:Not saved. Line ${first.line}:line:: ${first.message}:message:`,
        );
        return false;
      }
      try {
        await backend.writeVaultConfig(text, this.disk);
      } catch (err) {
        const detail = errorDetail(err);
        if (detail.includes("changed-on-disk")) {
          this.failure.set(null);
          await this.checkConflict();
        } else {
          this.failure.set(
            $localize`:@@vaultConfig.error.write:The vault configuration could not be saved: ${detail}:detail:`,
          );
        }
        return false;
      }
      this.failure.set(null);
      // The file is written in the form of the writer: the editor shows it.
      const read = await backend.readVaultConfig();
      this.fill(read.text, read.exists ? read.text : null, read.exists);
      // Reads the folder roles again and offers to rename the folder of a moved role (#1092).
      const root = this.workspace.vaultRoot();
      await Promise.all([
        this.ops.configSaved(`${root}/.nixe/config.json`, 0),
        this.settingsPage.refreshObsidian(),
      ]);
      return true;
    } finally {
      this.saving.set(false);
    }
  }

  private async checkConflict(): Promise<void> {
    const read = await backend.readVaultConfig();
    this.conflict.set(read.text);
  }
}

/** What failed, then the text of the core as detail. */
function readFailure(err: unknown): string {
  return $localize`:@@vaultConfig.error.read:The vault configuration could not be read: ${errorDetail(err)}:detail:`;
}
