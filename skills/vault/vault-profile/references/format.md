# The profile format

A profile is a folder: `profile.json` and its assets in `assets/<language>/`. The definition is [`schemas/vault-profile.schema.json`](https://github.com/GravionLabs/nixe/blob/main/schemas/vault-profile.schema.json) (ADR 0019); a complete one is in [example/](example/profile.json). Nothing in a profile is executed. No other keys are allowed.

| Key | Content |
| --- | --- |
| `schemaVersion` | `1` |
| `id` | `^[a-z][a-z0-9-]*$`, the folder name; not `para`, `school`, `teacher` |
| `version` | `1` for a new profile |
| `name`, `description` | a text per language, `en` required |
| `languages` | language codes, `en` among them |
| `roles` | at least one folder role: `path` (name per language), `description`, `below` or `belowIfPresent` |
| `files` | single files by role: `{ "asset", "name" }` |
| `templates` | list of `{ "asset", "name" }`, copied into the folder of the role `templates` |
| `agents` | `{ "asset", "headings" }`: the section of the rules file `AGENTS.md` |
| `welcome` | `{ "asset", "name" }`: the note a new vault opens on |
| `skills` | skill names the app installs, e.g. `vault-setup`, `vault-inbox`, `vault-pdf` |

## Roles

Use a standard role when it fits: `inbox`, `journal`, `templates`, `attachments`, `projects`, `areas`, `resources`, `archive`, `clippings`, `subjects`, `sources`, `exams`, `teaching`, `assessments`, `curricula`, `classes`, `links`. Every other key is an own role and needs a `description`: say what belongs in the folder, because `vault-inbox` files by it.

- One folder per role; `attachments` is never the folder of `inbox`.
- A folder name is relative to the vault root, without `..`, `\`, `:` or a leading `/`.
- `below: "<role>"` puts the folder inside the folder of that role. `belowIfPresent: { "role", "path" }` does so only in a vault that has the role, with its own `path`. A role has at most one of the two.
- A profile with templates has the role `templates`.

## Assets

- Every `asset` is a path below `assets/<language>/` and exists in every language of `languages`. UTF-8, at most 1 MiB, no symlinks.
- The rules section (`agents.asset`) starts with the first of `agents.headings` (`## Music school`) and lists every heading, one per language. It names no agent or harness; commands are skill names (`/vault-inbox`).
- Give every `name` and `path` in every language of `languages`.
