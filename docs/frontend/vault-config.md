# Editing the vault configuration

`.nixe/config.json` of the open vault ([ADR 0007](../adr/0007-vault-configuration-in-nixe.md)) is edited in a tab, its folder roles in a form (#1094) and the whole file as JSON (#1091). It opens from the button *Edit vault configuration…* of the settings page *Vault* and from the command `edit-vault-config` (group Vault, palette). The tab is the view `config` (`TabView`, not stored with the layout; `ConfigEditorComponent` in `features/config-editor/`).

The switch *Form | JSON* of the toolbar changes the view; the tab opens on *Form*. Both edit the same draft, so validation, save and conflict are the same.

## The form

`ConfigRolesComponent` shows a table of the folder roles: every standard role, then the own roles in the order of the file, each with folder and description. Below 40rem width the cells of a row go below each other.

- **Folder**: typed, or picked from the folders of the vault (`list_folders`). No system dialog, so it works on iOS.
- **Roles**: *Add role* adds an own one (letters, digits, `-`, `_`), which needs a folder and a description; *Remove* takes the entry of a role out of the file; the toast offers *Undo*, which puts it back as it was. A standard role left without folder, description and other keys is removed too.
- **Faults** of the schema and of the core (`validate_vault_config`) show at the folder or description of their role (two roles on one folder: at the second one in the file), the others above the table.
- **Text** (`core/workspace/vault-config-form.ts`, pure: JSON text in, changed JSON text out): an edit replaces only the value it names, so unknown keys (also inside a role entry) and the order of the file stay.
- A draft that is no valid JSON, or whose `folders` is no object, shows a message with a button to the JSON view.
- While the file is read the form shows placeholders; a failed read says that the configuration could not be read, with the text of the core as detail and *Retry*.

## The JSON editor

A CodeMirror 6 editor in JSON mode, the same set-up as the YAML of a base (`BaseSourceComponent`): monospace, the theme and zoom of the app, `Mod+S` saves (in the form too).

- **Marks** (`core/workspace/vault-config-text.ts`, pure): `parseJson` reads the text and notes the span of every member by its path (`folders.areas`), so a fault lands on its place; a JSON syntax fault (a missing comma) stops at the place where the reader stopped. The schema (`vault-config-schema.ts`: a wrong type, an own role without description) and the rules of the core (`validate_vault_config`: one role per folder, a path inside the vault) are shown at the member they name, else at its parent. The text is checked 400 ms after typing; the first fault is shown below the editor with its line.
- **Completion**: known keys at the top and in each section, the standard roles in `folders`, `path` and `description` in a role, the archive formats of `links.archive` and the colors of `links.colors`. `placeAt` scans to the cursor tolerantly, so it also works in a text that is not valid yet.
- A role whose folder does not exist is reported below the toolbar, in both views.

## Save and conflicts

`VaultConfigEditService` (`core/workspace/`) holds the draft, so switching the tab loses nothing; another vault drops it.

- **Save** checks the text like the marks do and refuses a file with faults (the message names the line of the first one). Then `write_vault_config` writes through the config writer of the core (`vault::config::write_text`): `schemaVersion` is set when missing, the order of the keys and the keys Nixe does not know (a newer Nixe wrote them) stay. The editor then shows the file as written, the folder roles and the settings page are read again; the other readers ask the core per call, so the new configuration applies without a restart.
- **A moved role**: after a save that gives a role a folder that does not exist while the old one does, the app asks to rename the folder (`VaultOpsService.configSaved`, #1092).
- **Without the file** the editor starts from the configuration in effect (`read_vault_config`: defaults and what `.obsidian/` gave); the first save creates the file.
- **Changed on disk** (a Git pull, an agent): the service passes the text it read (`expected`) with every write, and the core refuses a file that differs (`changed-on-disk`). The index event of a vault change and the opening of the tab check the same. With nothing typed the editor shows the new file; with unsaved edits a bar offers *Reload* (discards the edits) and *Keep mine* (the next save replaces the version on disk). The file is never overwritten silently.

The demo build answers the commands in memory (`src/demo/nixe/demo.ts`); the e2e test is `e2e/vault-config.e2e.ts`.
