import { Injectable } from "@angular/core";

import type { ProfileInfo, ProfileReport } from "../file/backend";
import { backend } from "../file/backend";

/**
 * The built-in vault profiles and their `apply` (#1099, ADR 0019): the typed wrapper of the
 * commands `vault_profiles` and `vault_apply_profile`. It has no state and no screen; "New vault"
 * (#758) builds on it. Any profiles combine: they are applied in the order given.
 */
@Injectable({ providedIn: "root" })
export class VaultProfilesService {
  /** The built-in profiles. */
  list(): Promise<ProfileInfo[]> {
    return backend.vaultProfiles();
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
