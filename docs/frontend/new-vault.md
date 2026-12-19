# New vault

`File → New Vault…` (command `new-vault`, also a card on the start page without a vault) creates a vault of a type
(#1088, Feature #758). It replaces the vault template repositories.

The dialog (`features/new-vault/`, state in `core/workspace/new-vault.service.ts`) asks for:

- **Folder**: chosen with the folder picker; it must not exist or be empty. A folder with content is refused with a
  message and nothing is written.
- **Type of vault**: the profiles of the core, built-in and own (`VaultProfilesService`, name and description in the
  UI language, English as the fallback). Several can be ticked; they are applied in the order of the list. The link
  **Vault profiles…** opens [the dialog of the profiles](vault-profiles.md) above this one. A profile from a Git
  repository shows the repository, and its rules for agents before the vault is created (#1246).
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

## After the creation (#1100)

1. **Welcome note.** The profile brings `Welcome.md` (`Willkommen.md`) in the language of the vault; it links the daily
   workflows of the profile (`/vault-inbox`, …). Several profiles give one note with a section for each. It is
   written with the vault, so it is in the first commit, and the vault opens on it.
2. **Git.** `vault_init_git` makes the folder a repository with the `.gitignore` block of
   [vault-git.md](../vault-git.md) and one commit of the created files on the branch `main` (whatever
   `init.defaultBranch` says): the working tree is clean. The optional field **Git remote** becomes `origin`; empty
   skips it. Creating pushes nothing; the first sync pushes `main` to the remote, also an empty one, and makes
   `origin/main` its upstream ([vault-git.md](../vault-git.md#the-first-push), signing in to a host is #352).
3. **Skills.** On the desktop the checkbox **Install the skills of the profiles** (on by default) opens a terminal
   tab that runs `npx skills add GravionLabs/nixe --skill … -y` with the skills of the chosen profiles
   (`skillsAddPreset`, the id `skills-add:a,b` that `terminal.rs` turns into the command; the names are checked).
   Without the box the welcome note has a section **Skills** with the command for later. On iOS (no terminal) there is
   no checkbox and the note says the skills are installed from a computer. Without `npx` the terminal notice names what
   to install.

A failure of Git is a notice (“The vault was created, but not put under Git: …”), a failure of the skills install is the
notice of the terminal; the created vault stays as it is and opens in both cases.
