# Vault profiles: the built-in manifests

The built-in profiles `para`, `school` and `teacher` are data in `src-tauri/profiles/`, in the
format of [ADR 0019](adr/0019-vault-profiles-a-manifest-that-the-core-applies.md). The engine of the
core loads and applies them: [backend/vault-profiles.md](backend/vault-profiles.md) (#1086).

```text
src-tauri/profiles/
  _core/AGENTS-core.md          the core block of the rules file
  <id>/profile.json             the manifest
  <id>/assets/<en|de>/          AGENTS.md (the profile section), the profile file, templates/
schemas/vault-profile.schema.json
schemas/fixtures/vault-profile/invalid/   manifests the schema must refuse
```

- The schema is the definition of the format. A manifest has English names always; `de` is optional
  per text, but a built-in profile has every name in both languages.
- Rules for combining profiles are data: `below`, `belowIfPresent` (school's `subjects` and
  teacher's `teaching` go below `areas` when the vault has it).
- No key and no asset text names an agent or a harness; the rules file is `AGENTS.md`.

## Own profiles

A profile of your own is a folder `profiles/<id>/` in the app data folder of Nixe, in the same
format: `profile.json` and `assets/<language>/…`.

| System | Folder |
| --- | --- |
| Linux | `$XDG_DATA_HOME/dev.nixe.app/profiles/` (default `~/.local/share/…`) |
| macOS | `~/Library/Application Support/dev.nixe.app/profiles/` |
| Windows | `%APPDATA%\dev.nixe.app\profiles\` |

`Save vault as profile…` makes one from the layout of the open vault, without its notes
([frontend](frontend/vault-profiles.md#save-vault-as-profile-1244)).

"New vault" and `nixe vault` offer it after the built-in ones. The id is the folder name; `para`,
`school` and `teacher` are reserved, so a copy needs a new id. A faulty profile is not offered;
`nixe vault profiles` says why ([rules](backend/vault-profiles.md#own-profiles-1241)). Try one
without writing anything: `nixe vault setup <id> --dry-run`. The skill
[`vault-profile`](skills/vault.md) writes one from a description.

## Profiles from a Git repository

A school or a team keeps profiles in a repository on GitHub: each top-level folder with a `profile.json` is one, in
the same format. Add its URL in `Vault profiles…` ([frontend](frontend/vault-profiles.md#git-repositories-1246)); you
check every text before the profiles are offered. The id is `<host>/<owner>/<repository>/<id>`, for example
`github.com/example-school/profiles/chemistry`. What such a profile may bring:
[ADR 0020](adr/0020-what-a-profile-from-a-git-repository-may-bring.md).

## Tests

`test/skills/vault/vault-profiles.test.ts` (run by `pnpm test`):

- each manifest validates against the schema; each invalid fixture is refused with the path of the fault;
- English and German cover the same roles, files and templates, and every asset exists;
- the old assets of the script are gone (#1087): `vault-setup` calls `nixe vault setup`.
