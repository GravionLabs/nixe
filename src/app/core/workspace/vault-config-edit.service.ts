import { Injectable, effect, inject, untracked } from "@angular/core";

import { backend } from "../file/backend";
import { IndexService } from "../index/index.service";
import { SettingsPageService } from "../settings/settings-page.service";
import { JsonFileDraft } from "./json-file-draft";
import type { ConfigDiagnostic } from "./vault-config-text";
import { configDiagnostics } from "./vault-config-text";
import { VaultOpsService } from "./vault-ops.service";
import { WorkspaceService } from "./workspace.service";

/**
 * The editor of `.nixe/config.json` (#1091): the text of the file in a tab, saved as a whole by
 * the config writer of the core after it was validated. The draft lives here, so switching the tab
 * loses nothing; conflicts with the file on disk are those of `JsonFileDraft`.
 */
@Injectable({ providedIn: "root" })
export class VaultConfigEditService extends JsonFileDraft {
  private readonly workspace = inject(WorkspaceService);
  private readonly index = inject(IndexService);
  private readonly ops = inject(VaultOpsService);
  private readonly settingsPage = inject(SettingsPageService);

  constructor() {
    super();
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

  protected override available(): boolean {
    return !!this.workspace.vaultRoot();
  }

  protected readFile(): Promise<{ text: string; exists: boolean }> {
    return backend.readVaultConfig();
  }

  protected async diagnose(text: string): Promise<ConfigDiagnostic[]> {
    const faults = await backend.validateVaultConfig(text).catch(() => []);
    return configDiagnostics(text, faults);
  }

  protected writeFile(text: string, expected: string | null): Promise<unknown> {
    return backend.writeVaultConfig(text, expected);
  }

  protected readFailure(detail: string): string {
    return $localize`:@@vaultConfig.error.read:The vault configuration could not be read: ${detail}:detail:`;
  }

  protected writeFailure(detail: string): string {
    return $localize`:@@vaultConfig.error.write:The vault configuration could not be saved: ${detail}:detail:`;
  }

  /** Reads the folder roles again and offers to rename the folder of a moved role (#1092). */
  protected async saved(): Promise<void> {
    const root = this.workspace.vaultRoot();
    await Promise.all([
      this.ops.configSaved(`${root}/.nixe/config.json`, 0),
      this.settingsPage.refreshObsidian(),
    ]);
  }
}
