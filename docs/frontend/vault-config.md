# Editing the vault configuration

`.nixe/config.json` of the open vault ([ADR 0007](../adr/0007-vault-configuration-in-nixe.md)) is edited as JSON in a tab (#1091), the first step before a form. It opens from the button *Edit vault configuration…* of the settings page *Vault* and from the command `edit-vault-config` (group Vault, palette). The tab is the view `config` (`TabView`, not stored with the layout; `ConfigEditorComponent` in `features/config-editor/`).

## The editor

A CodeMirror 6 editor in JSON mode, the same set-up as the YAML of a base (`BaseSourceComponent`): monospace, the theme and zoom of the app, `Mod+S` saves.

- **Marks** (`core/workspace/vault-config-text.ts`, pure): `parseJson` reads the text and notes the span of every member by its path (`folders.areas`), so a fault lands on its place; a JSON syntax fault (a missing comma) stops at the place where the reader stopped. The schema (`vault-config-schema.ts`: a wrong type, an own role without description) and the rules of the core (`validate_vault_config`: one role per folder, a path inside the vault) are shown at the member they name, else at its parent. The text is checked 400 ms after typing; the first fault is shown below the editor with its line.
- **Completion**: known keys at the top and in each section, the standard roles in `folders`, `path` and `description` in a role, the archive formats of `links.archive` and the colors of `links.colors`. `placeAt` scans to the cursor tolerantly, so it also works in a text that is not valid yet.
- A role whose folder does not exist is reported below the toolbar (the renaming of the folder is a separate step, #1092).

## Save and conflicts

`VaultConfigEditService` (`core/workspace/`) holds the draft, so switching the tab loses nothing; another vault drops it.

- **Save** checks the text like the marks do and refuses a file with faults (the message names the line of the first one). Then `write_vault_config` writes through the config writer of the core (`vault::config::write_text`): `schemaVersion` is set when missing, the order of the keys and the keys Nixe does not know (a newer Nixe wrote them) stay. The editor then shows the file as written, the folder roles and the settings page are read again; the other readers ask the core per call, so the new configuration applies without a restart.
- **Without the file** the editor starts from the configuration in effect (`read_vault_config`: defaults and what `.obsidian/` gave); the first save creates the file.
- **Changed on disk** (a Git pull, an agent): the service passes the text it read (`expected`) with every write, and the core refuses a file that differs (`changed-on-disk`). The index event of a vault change and the opening of the tab check the same. With nothing typed the editor shows the new file; with unsaved edits a bar offers *Reload* (discards the edits) and *Keep mine* (the next save replaces the version on disk). The file is never overwritten silently.

The demo build answers the commands in memory (`src/demo/nixe/demo.ts`); the e2e test is `e2e/vault-config.e2e.ts`.
