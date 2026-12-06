# New vault

`File → New vault…` (command `new-vault`, also a card on the start page without a vault) creates a vault of a type
(#1088, Feature #758). It replaces the vault template repositories.

The dialog (`features/new-vault/`, state in `core/workspace/new-vault.service.ts`) asks for:

- **Folder**: chosen with the folder picker; it must not exist or be empty. A folder with content is refused with a
  message and nothing is written.
- **Type of vault**: the built-in profiles of the core (`VaultProfilesService`, name and description in the UI
  language, English as the fallback). Several can be ticked; they are applied in the order of the list.
- **Language**: the languages of the ticked profiles. Default: the UI language when a ticked profile has it, else
  English.

As soon as a folder and a profile are chosen, the service runs a dry run and the dialog lists the folders and files
that will be created. **Create vault** writes them and opens the folder as the vault. The result equals
`nixe vault setup <profile> --language <code>`: both run `vault::profile::apply_all`.

The command `vault_create_from_profiles` (`docs/backend/tauri-commands.md`) checks that the folder is empty or new and
removes what a failed run created (the folder itself when it was new), so no half vault stays and no existing file is
touched. The dialog stays open with the error.

Keyboard: the dialog takes the focus, Tab walks folder, profiles, language and buttons, Enter in the form creates,
Escape closes (off while creating). The dialog has the `md` size class and fits the narrow width.

Git, the welcome note and the offer to install the skills are not part of it.
