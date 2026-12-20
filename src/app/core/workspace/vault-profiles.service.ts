import { Injectable, signal } from "@angular/core";

import type {
  OwnProfiles,
  ProfileInfo,
  ProfileReport,
  ProfileRepository,
  RepositoryReview,
  VaultProfileContents,
} from "../file/backend";
import { backend } from "../file/backend";
import { joinPath } from "../markdown/paths";

/** Why an id cannot be the one of a new own profile. */
export type ProfileIdProblem = "invalid" | "reserved" | "taken";

/** The longest id of an own profile, as the core has it. */
const ID_LIMIT = 64;

function idProblemMessage(problem: ProfileIdProblem): string {
  switch (problem) {
    case "invalid":
      return $localize`:@@vaultProfiles.id.invalid:Use lowercase letters a–z, digits and hyphens, starting with a letter.`;
    case "reserved":
      return $localize`:@@vaultProfiles.id.reserved:A built-in profile has this id.`;
    case "taken":
      return $localize`:@@vaultProfiles.id.taken:An own profile has this id already.`;
  }
}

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

  /** Whether the dialog `Save vault as profile…` (#1244) is open. */
  readonly saving = signal(false);

  openSave(): void {
    this.saving.set(true);
  }

  closeSave(): void {
    this.saving.set(false);
  }

  /** What the open vault saved as a profile would hold; rejects with why it cannot be one. */
  contents(): Promise<VaultProfileContents> {
    return backend.vaultProfileContents();
  }

  /** Saves the open vault as the own profile `id`; `expected`: what was listed. */
  async saveVault(id: string, name: string, expected: VaultProfileContents): Promise<void> {
    await backend.vaultProfileFromVault(id, name, expected);
    this.revision.update((n) => n + 1);
  }

  open(): void {
    this.visible.set(true);
  }

  close(): void {
    this.visible.set(false);
  }

  /** The profiles: built-in, own and of confirmed repositories. */
  list(): Promise<ProfileInfo[]> {
    return backend.vaultProfiles();
  }

  /** The confirmed Git repositories with profiles (#1246). */
  repositories(): Promise<ProfileRepository[]> {
    return backend.vaultProfileRepositories();
  }

  /** Fetches the repository at `url`; nothing of it is offered before `confirmRepository`. */
  addRepository(url: string): Promise<RepositoryReview> {
    return backend.vaultProfileRepositoryAdd(url);
  }

  /** Fetches a repository again; the confirmed commit stays in use. */
  updateRepository(id: string): Promise<RepositoryReview> {
    return backend.vaultProfileRepositoryUpdate(id);
  }

  /** Puts the commit the user was shown into use. */
  async confirmRepository(id: string, commit: string): Promise<void> {
    await backend.vaultProfileRepositoryConfirm(id, commit);
    this.revision.update((n) => n + 1);
  }

  /** Drops a repository that was fetched and not confirmed. */
  discardRepository(id: string): Promise<void> {
    return backend.vaultProfileRepositoryDiscard(id);
  }

  /** Removes a repository with its profiles. No vault changes. */
  async removeRepository(id: string): Promise<void> {
    await backend.vaultProfileRepositoryRemove(id);
    this.revision.update((n) => n + 1);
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
    return backend.revealPath(joinPath(folder, id));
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

/** The error of the id field of a new own profile; undefined when `id` can be used. */
export function profileIdError(
  id: string,
  reserved: readonly string[],
  taken: readonly string[],
): { kind: ProfileIdProblem; message: string } | undefined {
  const problem = profileIdProblem(id, reserved, taken);
  return problem === null ? undefined : { kind: problem, message: idProblemMessage(problem) };
}
