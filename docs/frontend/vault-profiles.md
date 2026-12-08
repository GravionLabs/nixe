# Vault profiles

`Vault profiles…` (command `vault-profiles`, group File; also a link below the types in
[New vault](new-vault.md)) manages the own [vault profiles](../vault-profiles.md) (#1242). The dialog is
`features/vault-profiles/`; `core/workspace/vault-profiles.service.ts` holds the calls and whether it is open.

It lists the built-in profiles and then the own ones with name, id and `built-in` or `own`. A broken own profile
is listed with its folder name and the fault ([backend](../backend/vault-profiles.md#own-profiles-1241) names the
faults). When the folder of the own profiles itself cannot be read, one row shows that fault with **Retry**.
On iOS, where a row has no actions, every fault has **Retry**.

- **Copy…** (built-in only) asks for an id and a name. After the first submit, the id is refused at its field when it is not
  `a–z`, digits and hyphens starting with a letter (at most 64 characters), is the id of a built-in profile, or is
  the folder of an own one; the core checks again, and its "already exists" shows at the field too. The copy gets the manifest and the assets, with the name in
  every language of the profile. The description stays.
  Once the id or the name was typed, Cancel, Escape and the close button ask before the entry is discarded.
- **Show in folder** (own only) opens the file manager on the profile folder, where the manifest is edited.
- **Delete…** (own only) asks first, then moves the folder to the trash of the system. When the system refuses,
  the error shows and the folder stays. No vault changes: a vault made from the profile keeps its files and its
  configuration.

While the list is read, the dialog shows a skeleton; when it cannot be read, the error and **Retry**. The actions of
the rows are disabled while one of them runs.

A copy or a delete raises `VaultProfilesService.revision`; an open "New vault" dialog reads its profiles again and
unticks a deleted one. On iOS the dialog only lists the profiles.

Tests: `vault-profiles.component.spec.ts`, `vault-profiles.service.spec.ts`, `vault::profile::copy` (Rust) and
`e2e/vault-profiles.e2e.ts`.
