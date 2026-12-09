# Vault profiles

`Vault profiles…` (command `vault-profiles`, group File; also a link below the types in
[New vault](new-vault.md)) manages the own [vault profiles](../vault-profiles.md) (#1242). The dialog is
`features/vault-profiles/`; `core/workspace/vault-profiles.service.ts` holds the calls and whether it is open.

It lists the built-in profiles and then the own ones with name, id and `built-in` or `own`. A broken own profile
is listed with its folder name and the fault ([backend](../backend/vault-profiles.md#own-profiles-1241) names the
faults). When the folder of the own profiles itself cannot be read, one row shows that fault with **Retry**.
On iOS, where a row has no actions, every fault has **Retry**. A profile of a Git repository is listed with its
repository and the skills it names that are not offered; it has no actions.

- **Copy…** (built-in only) asks for an id and a name. After the first submit, the id is refused at its field when it is not
  `a–z`, digits and hyphens starting with a letter (at most 64 characters), is the id of a built-in profile, or is
  the folder of an own one; the core checks again, and its "already exists" shows at the field too. The copy gets the manifest and the assets, with the name in
  every language of the profile. The description stays.
  Once the id or the name was typed, Cancel, Escape and the close button ask before the entry is discarded.
- **Edit…** (own only, a broken one too) closes the dialog (and "New vault") and opens `profile.json` in a tab
  ([below](#the-manifest-editor-1243)).
- **Show in folder** (own only) opens the file manager on the profile folder, where the assets lie as ordinary files.
- **Delete…** (own only) asks first, then moves the folder to the trash of the system. When the system refuses,
  the error shows and the folder stays. No vault changes: a vault made from the profile keeps its files and its
  configuration.

While the list is read, the dialog shows a skeleton; when it cannot be read, the error and **Retry**. The actions of
the rows are disabled while one of them runs.

A copy, a delete or a saved manifest raises `VaultProfilesService.revision`; an open "New vault" dialog reads its profiles again and
unticks a deleted one. On iOS the dialog only lists the profiles.

## Git repositories (#1246)

Below the list (not on iOS) are the Git repositories with profiles (`profile-repositories.component.ts`), each with
its confirmed commit and the profiles that are refused, with the reason
([rules](../backend/vault-profiles.md#profiles-from-a-git-repository-1246)). While they are read, a skeleton shows;
without one, a text points at the URL field.

- **Add repository…** fetches the URL and **Update** fetches again, never on its own. What came is shown in
  *Check the profiles* (`repository-review.component.ts`): every new or changed text as plain source, the rules for
  agents first, new paths, new skills and those that are not offered. **Use these profiles** or **Use this version**
  puts that commit into use; Cancel has the focus at first; it,
  Escape and the close button leave everything as it was. Without a newer commit a
  message says so.
- **Remove…** asks, then removes the repository with its profiles. No vault changes.
- A typed URL that is not added is kept during **Copy…**; Escape, the close buttons and **Edit…** ask before it is
  dropped.
- A fetch shows a progress bar. A repository that is missing or not accessible is named as such.
- A missing or rejected sign-in names the settings page Sync, where the user signs in.

"New vault" shows the repository beside the name of a profile and its rules for agents before the vault is created.

## Save vault as profile (#1244)

`Save vault as profile…` (command `save-vault-as-profile`, group File; with an open vault, not on iOS) makes an own
profile from the layout of the open vault. The dialog (`features/vault-profiles/save-vault-profile.component.ts`)
asks for id and name, checked as for **Copy…**, and lists what the profile will hold: the folder roles, the file
roles, the templates and the rules ([what is read](../backend/vault-profiles.md#the-vault-as-a-profile-1244)). A
vault that cannot be a profile shows the reason and **Retry** instead. When the vault changed since it was listed,
nothing is written and the list is read again. After the save, `Vault profiles…` opens with the new profile.

## The manifest editor (#1243)

The tab (`features/config-editor/profile-editor.component.ts`, one per profile) is the JSON editor of the
[vault configuration](vault-config.md) without the form and the completion. The core checks the text with what
loading a profile uses (`vault_profile_validate`): the schema, the id, the descriptions of own roles and every
asset in every language of the profile. Each fault is marked at its place and the first one is named with its line
below the editor. **Save** (`Mod+S`) writes only a manifest without faults, as typed.

The draft of a profile (`core/workspace/vault-profile-edit.service.ts`) outlives its tab until the app quits.
A file that changed on disk is a conflict with **Reload** and **Keep mine**, found by a save, when the tab is shown
and when the window gets the focus (the folder of the profiles is not watched). Both editors share this in
`core/workspace/json-file-draft.ts`. Deleting a profile closes its tab and drops the draft. A save raises
`VaultProfilesService.revision`; the next preview of "New vault" uses the saved manifest.

Tests: `vault-profile-edit.service.spec.ts`, `profile-editor.component.spec.ts`, `vault::profile::edit` (Rust),
`vault-profiles.component.spec.ts`, `profile-repositories.component.spec.ts`, `save-vault-profile.component.spec.ts`, `vault-profiles.service.spec.ts`, `vault::profile::copy` (Rust) and
`e2e/vault-profiles.e2e.ts`.
