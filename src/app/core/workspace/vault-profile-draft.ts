import { backend } from "../file/backend";
import { JsonFileDraft } from "./json-file-draft";
import type { ConfigDiagnostic } from "./vault-config-text";
import { manifestDiagnostics } from "./vault-config-text";

/** The draft of `profile.json` of the own profile `id` (#1243). */
export class VaultProfileDraft extends JsonFileDraft {
  constructor(
    readonly id: string,
    private readonly onSaved: () => void,
  ) {
    super();
  }

  protected readFile(): Promise<{ text: string; exists: boolean }> {
    return backend.vaultProfileRead(this.id);
  }

  /** The faults of the manifest at their places, for the editor and before a save. */
  async diagnose(text: string): Promise<ConfigDiagnostic[]> {
    const faults = await backend.vaultProfileValidate(this.id, text).catch(() => []);
    return manifestDiagnostics(text, faults);
  }

  protected writeFile(text: string, expected: string | null): Promise<unknown> {
    return backend.vaultProfileWrite(this.id, text, expected);
  }

  protected readFailure(detail: string): string {
    return $localize`:@@vaultProfiles.edit.error.read:The profile could not be read: ${detail}:detail:`;
  }

  protected writeFailure(detail: string): string {
    return $localize`:@@vaultProfiles.edit.error.write:The profile could not be saved: ${detail}:detail:`;
  }

  protected saved(): Promise<void> {
    this.onSaved();
    return Promise.resolve();
  }
}
