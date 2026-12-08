import { Injectable, signal } from "@angular/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";

import type { OwnProfiles, ProfileInfo, ProfileReport } from "../file/backend";
import { backend } from "../file/backend";
import { joinPath } from "../markdown/paths";

/** Why an id cannot be the one of a new own profile. */
export type ProfileIdProblem = "invalid" | "reserved" | "taken";

/** The longest id of an own profile, as the core has it. */
const ID_LIMIT = 64;

/**
 * The vault profiles (#1099, ADR 0019): the typed wrapper of their commands, and whether the
 * dialog `Vault profiles…` (#1242) is open. "New vault" (#758) builds on it. Any profiles combine:
 * they are applied in the order given.
 */
@Injectable({ providedIn: "root" })
export class VaultProfilesService {
  /** Whether the dialog `Vault profiles…` is open. */
  readonly visible = signal(false);
  /** Raised when an own profile was added or removed, so that a list reads again. */
  readonly revision = signal(0);

  open(): void {
    this.visible.set(true);
  }

  close(): void {
    this.visible.set(false);
  }

  /** The profiles, built-in and own. */
  list(): Promise<ProfileInfo[]> {
    return backend.vaultProfiles();
  }

  /** The folder of the own profiles and the faulty ones that `list` leaves out. */
  own(): Promise<OwnProfiles> {
    return backend.vaultOwnProfiles();
  }

  /** Copies the built-in profile `from` to the own profile `id`; rejects with the refusal. */
  async copy(from: string, id: string, name: string): Promise<void> {
    await backend.vaultProfileCopy(from, id, name);
    this.revision.update((n) => n + 1);
  }

  /** Moves the own profile `id` to the trash of the system. No vault changes. */
  async remove(id: string): Promise<void> {
    await backend.vaultProfileDelete(id);
    this.revision.update((n) => n + 1);
  }

  /** Shows the folder of the own profile `id` in the file manager; `folder`: of `own()`. */
  reveal(folder: string, id: string): Promise<void> {
    return revealItemInDir(joinPath(folder, id));
  }

  /**
   * What applying `profiles` to `folder` in `language` would create, one report per profile;
   * writes nothing. `language` null: the vault's, else English. A later profile is planned against
   * the folder as it is, so a path an earlier profile creates shows as created in both.
   */
  preview(folder: string, profiles: string[], language: string | null): Promise<ProfileReport[]> {
    return backend.vaultApplyProfile(folder, profiles, language, true);
  }

  /** Applies `profiles` to `folder` in turn; rejects with the refusal of the engine. */
  apply(folder: string, profiles: string[], language: string | null): Promise<ProfileReport[]> {
    return backend.vaultApplyProfile(folder, profiles, language, false);
  }
}

/** The name of a profile in `language`, else English. */
export function profileName(info: ProfileInfo, language: string): string {
  return info.name[language] ?? info.name["en"] ?? info.id;
}

/** The description of a profile in `language`, else English. */
export function profileDescription(info: ProfileInfo, language: string): string {
  return info.description[language] ?? info.description["en"] ?? "";
}

/**
 * Why `id` cannot be a new own profile, else null: the pattern of the manifest, the ids of the
 * built-in profiles (`reserved`) and the folders there are (`taken`). The core checks it again.
 */
export function profileIdProblem(
  id: string,
  reserved: readonly string[],
  taken: readonly string[],
): ProfileIdProblem | null {
  if (id.length > ID_LIMIT || !/^[a-z][a-z0-9-]*$/.test(id)) return "invalid";
  if (reserved.includes(id)) return "reserved";
  return taken.includes(id) ? "taken" : null;
}
