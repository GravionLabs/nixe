# The schema of `.nixe/config.json`

One description of the file ([ADR 0007](adr/0007-vault-configuration-in-nixe.md)) for the core and
the frontend, so a JSON editor and a form cannot drift from what the core accepts (#1090).

## Files

| File | Role |
|---|---|
| `schemas/vault-config.schema.json` | the JSON Schema (draft 2020-12): titles and descriptions of every key, the standard folder roles as known keys of `folders`, an own role as any other key with `path` and a non-empty `description`, the role name pattern (letters, digits, `-`, `_`). Unknown keys are allowed, as the core keeps them. |
| `schemas/fixtures/vault-config/` | the fixtures both sides run: `valid/` (schema accepts, core reads without loss), `invalid/` (schema rejects), `faults/` (schema accepts, the core rejects). |
| `src-tauri/src/vault/config.rs` | `KNOWN_KEYS`, `LINK_COLORS`, the reading of the keys and the public interface of the module. |
| `src-tauri/src/vault/config/entry.rs`, `path.rs` | a `folders` or `files` entry and the layout; the path rules. |
| `src-tauri/src/vault/config/faults.rs` | `validate`, `validate_vault` and the checks of a written text. |
| `src-tauri/src/vault/config/write.rs` | `SCHEMA_VERSION`, the writer, the text the editor reads and writes, `inbox.convert`. |
| `src-tauri/src/vault/config/roles.rs` | `STANDARD_FOLDER_ROLES`, setting and removing a folder role. |
| `src-tauri/src/vault/config/link_colors.rs` | `links.colors`. |
| `src-tauri/src/vault/config/follow.rs` | what follows a rename or move. |
| `src-tauri/src/vault/config/schema_tests.rs` | the agreement tests. |
| `src/app/core/workspace/vault-config-schema.ts` | the Zod schema and `ConfigFault`. |

## The agreement of core and schema

The Rust side reads the file per key from a JSON map (unknown keys must survive a write), so there
is no single Rust type the schema could be derived from. The tests in `config/schema_tests.rs` hold both together:

- the keys of the schema are exactly `KNOWN_KEYS`, the keys of `folders` exactly
  `STANDARD_FOLDER_ROLES`: a key added to the core only fails the test until the schema has it;
- the standard roles of `skills/vault/vault-setup/assets/standard-roles.json` are the same (the
  other lists of the skills and of the frontend are compared by their Vitest tests);
- every fixture of `valid/` validates against the schema (`jsonschema`, a dev-dependency) and the
  core reads it without loss (language, roles, paths, descriptions, sections);
- every fixture of `invalid/` is rejected by the schema, every one of `faults/` is accepted by the
  schema and has a fault in the core.

When a key is added: the reading code, `KNOWN_KEYS`, the schema, the Zod schema and a fixture.

## `daily`, `weekly` and `monthly`

The three sections have the same keys. Those of `daily` configure the note of a day, `weekly` the
note of `nixe weekly` and `monthly` the note of `nixe monthly` ([cli.md](cli.md)).
The vault health report counts no note of these three sections as an orphan.

| Key | Meaning | Missing |
|---|---|---|
| `folder` | the vault-relative folder of the notes | the folder of the role `journal`, else the vault root |
| `format` | the name of the note as a date format of Moment.js; a `/` makes folders | `daily`: `YYYY-MM-DD`, `weekly`: `gggg-[W]ww`, `monthly`: `YYYY-MM` |
| `template` | the vault-relative path of the template, with or without `.md` | an empty note |

```json
{
  "weekly": { "folder": "Journal/Weeks", "format": "GGGG-[W]WW", "template": "Templates/Week" },
  "monthly": { "folder": "Journal/Months", "format": "YYYY-MM", "template": "Templates/Month" }
}
```

- The name of a weekly or monthly note is made from the first day of its week or month, at midnight
  UTC. So each day of a week gives the same name, also with a token of a day, a month or a time.
- The first day of the week follows `language`: Monday for German, else Sunday. With a token of the
  ISO week in the format (`GGGG`, `GG`, `WW`, `W`, `Wo`; not as text in `[brackets]`) it is Monday
  in every language. There is no key for it.
- In a template of these notes `{{title}}` is the name of the note, `{{date}}` the first day of the
  week or month and `{{time}}` the time of now.
- A path outside the vault counts as unset and is a fault of the check. `weekly` and `monthly` have
  no fallback in the settings of the app.

The rules are in `src-tauri/src/moment/period.rs` (the first day, the default formats) and
`src-tauri/src/fileops.rs` (the sections with their defaults, `periodic_notes_config`). The app repeats
the first day and the name in `src/app/core/daily/period-core.ts`; both run the cases of
`src-tauri/tests/fixtures/periodic-notes.json`.

## Versions

`schemaVersion` is the version of the file; `SCHEMA_VERSION` in `config/write.rs` is the one this Nixe
writes, and a writer refuses a file with a newer one. A writer sets it on a file without one.

- **1**: `language`, `folders`, `files`, `newNotes.folder`, `templates`, `daily`, `links`, `inbox`.
- **2** (#1621): adds the values that only `.obsidian/app.json` had: `newNotes.linkFormat`
  (`shortest` | `relative` | `absolute`, the path form of new links and of rewritten ones),
  `newNotes.location` (`folder` | `current`; `current` puts a new note into the folder of the
  current note and wins over `newNotes.folder` and the role `inbox`) and `attachments.folder` (a
  vault path, or `./` and `./<sub>` relative to the note; wins over the role `attachments`). An
  unknown value of the first two is a warning and unset.

`weekly` and `monthly` (#2110) did not raise the version: they are optional, and an older Nixe keeps
them as unknown keys.

The import (`vault/import.rs`) writes version 2. A vault that was imported before has a file of
version 1 without these keys and the import never runs again, so a vault with `.obsidian/` and a
file of version 1 (or without `schemaVersion`) is topped up once from `.obsidian/app.json`: each of
the three keys is added where the file does not decide it yet (`newNotes.location` not over
`newNotes.folder` or the role `inbox`, `attachments.folder` not over the role `attachments`), the
other keys stay in their order, and the file becomes version 2, also when nothing was added. A file
of version 2 or newer, one that is no JSON object, or a vault without a readable `app.json` is not
touched.

The top-up is part of the one-time import, not a fallback: the readers take these keys from
`.nixe/config.json` only. A key the config leaves unset has its default; since #1674
`.obsidian/` is read only by the import and the vault detection (ADR 0007).

## Zod: tested against the fixtures, not generated

The Zod schema is written by hand and `vault-config-schema.spec.ts` runs it over the same fixtures
and compares the key lists with the JSON Schema. Generating it would add a build step and a
dependency (a JSON Schema to Zod converter) for one small file; the fixtures catch a drift the same
way and the Zod schema can use `looseObject` and an own-role rule that reads better by hand.

## Keys that follow a rename

A rename or move in Nixe (of a folder or file, also one above it) updates, in the same operation:

- every path of `folders` and `files`;
- `daily.folder`, `weekly.folder`, `monthly.folder`, `newNotes.folder`, `templates.folder` and `attachments.folder`;
- `daily.template`, `weekly.template` and `monthly.template`, also when the value has no `.md` (it
  stays without);
- the keys of `links.colors`, which are folders below the links folder.

A value relative to the note (`.`, `./...`) and a value that does not name the renamed path stay as
written; without a match the file is not written. A changed path is written vault-relative, without
outer slashes. A rename outside Nixe is not followed. The app settings (`dailyFolder` and others)
are not part of the vault and do not change.

## Rules the schema does not carry

The command `validate_vault_config(text?)` (read-only; `backend.validateVaultConfig`) returns
`{ path, message }` for each fault, `path` being the JSON path (`folders.journal`). Without `text`
it reads the file of the vault; with `text` it checks what an editor holds.

- one role per folder: the fault sits on the **second** role (file order); `attachments` and `inbox`
  on one folder report that they cannot share it;
- a path outside the vault (`..`, a drive, a UNC path) or the vault root as a role; for
  `attachments.folder` also below `./`;
- text that is no JSON object: one fault at `$`.

## No `$schema` key

Nixe writes no `$schema` key into a vault. An older Nixe would keep it as an unknown key, but a key
that points at a file of this repository is a promise nobody keeps (the URL changes with the
branch, the file is not offline) and a diff in every vault for no gain. An editor that wants the
schema gets it from the app, not from the file.
