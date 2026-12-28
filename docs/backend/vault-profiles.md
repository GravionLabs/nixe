# The profile engine (`vault/profile.rs`)

The core loads the vault profiles and applies one to a folder
([ADR 0019](../adr/0019-vault-profiles-a-manifest-that-the-core-applies.md), #1086). The manifests
themselves: [vault-profiles.md](../vault-profiles.md). The command line (#1098) and the Tauri
commands (#1099) call the engine.

## Loading

- `build.rs` embeds every file below `src-tauri/profiles/` with `include_str!` (`PROFILE_FILES`,
  keyed by the path relative to `profiles/`). A new profile or asset is a file there, no code.
- `builtin()` loads each `<id>/profile.json` once: valid against `schemas/vault-profile.schema.json`
  (the crate `jsonschema`, embedded schema), the id is the folder name, an own role has a
  description, every asset exists in every language of `languages`.
- `list(app_data)` gives id, version, names, descriptions, languages, skills and `source`
  (`builtin`, `own` or `fetched`): the built-in profiles, then the own ones by id, then those of
  [Git repositories](#profiles-from-a-git-repository-1246), and the faults. `find(app_data, id)`
  gives one profile; an id with a `/` is always a fetched one.

## Own profiles (#1241)

A folder `<app data>/profiles/<id>/` has the layout of a built-in one. The caller passes the app data
folder to `list`, `find`, `apply_all`, `skills_of` and `write_welcome` (the app:
`app.path().app_data_dir()`, the command line: `cli::data_dir()`); `None` or a missing `profiles/`
means no own profile. They are read at every call; only the built-in ones are kept in memory. Files
and folders starting with `.` in `profiles/` are ignored.

An own profile is left out with a `Fault` (its folder and the reason) when `profile.json` is invalid
against the schema (the reason names the field), its id differs from the folder or is the id of a
built-in profile, an own role has no description, an asset is missing in one of its `languages`, the
path of an asset leaves the profile folder (`..`; the schema alone does not catch every one), or
the folder, `profile.json`, an asset or a folder on the way to it is a symlink, is not UTF-8 or is
larger than 1 MiB. Files the manifest does not name are not read. A fault never hides another
profile; `find` of its id names it. A `name` of a file is checked to stay inside the vault, as for a
built-in profile.

## Profiles from a Git repository (#1246)

`vault/profile/remote.rs`, under the rules of
[ADR 0020](../adr/0020-what-a-profile-from-a-git-repository-may-bring.md).

- **Storage.** `<app data>/profile-repos/<hash>/` is a bare clone, `repositories.json` beside it holds id, URL and
  confirmed commit of each repository. An entry without a commit was fetched and not confirmed: nothing of it is
  offered, and the next `add` drops it.
- **URL.** `repository_of` is the only gate before the network: `gitsync::is_github_https` and exactly
  `<host>/<owner>/<repository>`. `add` and `update` pass it; `add_from` and `update_from` lie below it, so the tests
  read a `file://` repository.
- **Fetch.** `HEAD` of an anonymous remote into `refs/nixe/candidate`, at most 20 MiB, with the token of the host
  as for clone. libgit2 follows a redirect on the same host whatever it is told, so `refuse_redirect` asks the server
  first (`ureq`, no redirects) and a redirect is an error: a renamed repository is not followed. A 403 or 404 there is
  `repository-missing`, another failure of the server or the transfer `network`. A URL that the Git
  configuration of the computer replaces (`insteadOf`) is refused.
- **Reading.** `read_commit` reads each top-level folder with a `profile.json` from the Git objects of one commit:
  regular files only, the manifest and the assets it names. A profile that breaks a rule is refused with file and
  reason, the others stay. In addition to the ADR a path part like `CLAUDE~1` (a short name of Windows) is refused.
  The skills that are not a folder of `skills/*/` of this repository (`SKILLS`, embedded by `build.rs`) are dropped.
- **Confirm.** `add` and `update` return a `Review`: per profile what changed against the confirmed commit, new paths
  and skills, and the texts as source (a changed one as a diff with every line). The manifest is shown as it was
  understood, formatted and without JSON escapes. `confirm(id, commit)` moves the pin, only to the commit
  fetched last. `list`, `find` and the command line read the confirmed commit and never reach the network.
- `Report.repository` and `Report.rules` carry the rules text of a fetched profile to "New vault" and `--dry-run`.

## Copy and delete (#1242)

`vault/profile/copy.rs`. `copy(app_data, from, id, name)` writes the embedded files of the built-in profile `from`
to `profiles/<id>/`, with the new `id` and `name` in `profile.json`. It refuses an invalid, reserved or taken id and
an empty name before it writes; the files go into `profiles/.<id>.partial/` (ignored by the list), which is renamed
when complete. `delete(app_data, id, remove)` hands the folder `profiles/<id>` to `remove` (the app: the trash of
the system, crate `trash`, desktop only). `id` is one folder name, so nothing outside `profiles/` is reached, and a
symlink is removed itself. `own(app_data)` gives the folder and the faults for the dialog
([frontend](../frontend/vault-profiles.md)).

## The vault as a profile (#1244)

`vault/profile/from_vault.rs`. `contents(root)` gives what the profile of a vault holds and writes nothing;
`save(app_data, root, id, name, expected)` writes it as the own profile `id`. A profile is made to be passed on, so
only this is read:

- `folders` of `.nixe/config.json`: role, path and description. The paths are stored as they are, without `below`.
- `files`: role and path. The asset is empty; the vault's file is not read.
- The Markdown files of the template folder (`templates.folder`, else the role `templates`,
  as everywhere in the app) and below it. Hidden
  entries, symlinks, the folders of other roles and the files of file roles are left out. A vault with templates but
  without the role `templates` gets that role in the profile.
- The text below `## Vault-specific rules` of the rules file (`AGENTS.md`, else `CLAUDE.md`), without a core block.
  It becomes `agents`; its heading is the first one of the text that a new rules file lacks, else `## <name>` is put
  before the text.

The languages are English and the vault's `language`, with the same names and assets in both. The profile has no
welcome note and no skills.

Refused with the reason, nothing written: no folder role; two roles on one folder; an own role without a description;
a template folder that is the vault root, has another role, or (with templates) is not the folder of the role
`templates`; a path outside the vault; a rules file, template or template folder behind a symlink, larger than 1 MiB
or not UTF-8; a template name with `:` or `\`; an invalid, reserved or taken id; an empty name. `expected` is the
result of `contents` the user saw: when the vault gives another one now, `save` refuses with `changed-on-disk`.

## `apply(profile, language, folder)`

`language` is optional: without it the vault's `language` counts, else English.

1. Checks, before anything is written: another language than the vault's is refused; a role whose
   folder is the folder of another role is refused (so `attachments` never shares the inbox); a
   path outside the vault, a file where a folder belongs or a folder where a file belongs is
   refused; a `.nixe/config.json` that is invalid, newer or has a section of the wrong type is
   refused.
2. The configuration is merged in memory: an existing entry of `folders` or `files` is kept, a
   missing one added (an own role with its description); `below` and `belowIfPresent` resolve
   against the roles the vault has at that point, so `subjects` and `teaching` go below `areas`;
   `templates.folder` is set to the folder of the role `templates` when missing; `language` is set
   when missing; `profiles.<id>` records the version (a higher recorded one stays). An older school
   vault that names its profile `files.profile` keeps it and gets no `school-profile`.
3. The folders of the roles and the template folder are created; the templates, the file roles and
   are copied. The welcome note is not written by `apply` (the vault of the script has none): "New vault"
   writes it, see [new-vault.md](../frontend/new-vault.md). A file that exists is never touched (created with `create_new`);
   one with other content is reported in a notice.
4. The rules file: a folder without `AGENTS.md` and `CLAUDE.md` gets `AGENTS.md` (`# Vault`, the
   core block between `<!-- vault-core:start -->` and `<!-- vault-core:end -->`, `## Vault-specific
   rules`, the profile section) and `CLAUDE.md` with the one line `@AGENTS.md`. A vault with
   `AGENTS.md` is written there; its `CLAUDE.md` stays as it is, and a notice says when it lacks the
   import. A vault with only `CLAUDE.md` is written there, nothing is moved, a notice names the
   file. A missing core block is inserted after the first heading; an existing one is left
   (`/vault-setup update` renews it). The section is appended unless one of `agents.headings` is a
   line of the file. Line endings of the file are kept.
5. `.nixe/config.json` is written once, last, through `config::write_merged` (the writer of every
   other change: `schemaVersion` set, unknown keys and their order kept), and only when it changed.

The `Report` lists each path (a folder with a trailing `/`) as `created`, `kept` or `updated`
(`updated` only for the rules file and the configuration, which are added to, never replaced), and
the notices: a language without names (English names, the vault keeps the asked language), a kept
configuration entry, a kept file with other content, the rules file in use. A second `apply` of the
same profile reports every path as `kept` and writes nothing. Skills are not installed.

## Commands (#1099)

`preview` is `apply` with every write left out: the same checks, the same `Report`, nothing on disk.
`apply_all(app_data, ids, language, folder, dry_run)` looks every id up first and applies them in order. The
commands `vault_profiles` and `vault_apply_profile` (`commands/vault_ops.rs`, `docs/backend/tauri-commands.md`)
call these; `VaultProfilesService` is the frontend wrapper.

`create_from_profiles` (`vault/profile/create.rs`, behind `vault_create_from_profiles`) creates a new vault: it
refuses a folder that is not empty, runs `apply_all` and `write_welcome`, and on a failure removes what it
created.

## Tests

`src-tauri/src/vault/profile/tests.rs` (`cargo test --manifest-path src-tauri/Cargo.toml`):

- **Golden vaults.** `fixtures/vault-profiles/<profiles>-<language>/` were made by the script of
  `vault-setup` (`pwsh fixtures/vault-profiles/Update-GoldenVaults.ps1`): `para`, `school`, `teacher`,
  `para` then `school` and `para` then `teacher`, in English and German. `vault/` holds the files,
  `tree.txt` every folder and file (Git keeps no empty folder). The engine must make the same tree and
  the same files, except: `AGENTS.md` holds the script's `CLAUDE.md` text (with the core block of
  `_core/AGENTS-core.md`, which names a skill instead of a `.claude` path) and `CLAUDE.md` is the
  import; the configuration has `schemaVersion`, `profiles` and the descriptions of the own roles of
  `teacher` in addition (the script writes bare paths, which the vault schema refuses). Regenerate
  the folders when the script or its assets change, until #1087 removes the script's part.
- A second apply, another language, a kept file, the three cases of the rules file, conflicting
  roles, a configuration that cannot be merged, the invalid manifests of
  `schemas/fixtures/vault-profile/invalid/`.
- The vault as a profile (`from_vault.rs`): the round trip through `apply`, a vault full of notes, symlinks, each
  refusal.
- Profiles from a Git repository (`remote/tests.rs`): one test per rule and limit of ADR 0020.
- Own profiles: listed and applied from a `TestDir` as app data folder, each fault, symlinks.
- A dry run writes nothing, reports the same paths as the real run (empty folder, a vault with
  content, every profile and language) and gives the same refusals; several profiles in turn.
