# ADR 0019: Vault profiles: a manifest that the core applies

- Status: Accepted (owner, 2026-12-06)
- Date: 2026-12-06
- Issues: #1084 (Feature #1083)
- Supplements: [ADR 0007](0007-vault-configuration-in-nixe.md) (a new key `profiles` in
  `.nixe/config.json`)

## Context

A vault has a type: PARA, school, teacher. The type decides the folder roles and their names, the
templates, a profile file, the rules for agents and the skills. [ADR 0007](0007-vault-configuration-in-nixe.md)
defines the result, `.nixe/config.json`. Nothing defines the type itself.

Today the knowledge of a type is spread over five places: `vault-setup/assets/profiles.json`
(skills), `assets/<language>/folders.json` (roles and folder names), the template files, the assets
of `school-summary`, and code of `Invoke-VaultSetup.ps1` (for example "school on a vault with the
role `areas` puts `subjects` below it"). Only that PowerShell script can set a type up. The app
cannot, and iOS cannot run the script at all.

The rules for agents are written to `CLAUDE.md` today. That file is read by Claude Code only. A
vault is worked on with other agents too (Copilot, OpenCode, Codex), and they read `AGENTS.md`.

The owner decided on 2026-12-06 that Nixe creates a vault of a type itself ("New vault", #758),
that the vault template repositories are retired (#1071), and that vault types are to become
configurable in the long run. For that a type has to be data that the core reads.

## Decision

### A profile is a folder with a manifest

A vault type is a **profile**: a folder with `profile.json` and its asset files. The built-in
profiles live in `src-tauri/profiles/`:

```text
src-tauri/profiles/
  _core/AGENTS-core.md            the core block of the rules file, shared by all profiles
  para/profile.json
  para/assets/en/AGENTS.md        the profile section of the rules file
  para/assets/en/Welcome.md
  para/assets/en/templates/Note.md …
  para/assets/de/…
  school/…
  teacher/…
schemas/vault-profile.schema.json
```

Asset files are separate per language, because their text differs; the manifest gives them their
name in the vault.

### The manifest

`profile.json` of `para`, complete:

```json
{
  "schemaVersion": 1,
  "id": "para",
  "version": 1,
  "name": { "en": "PARA", "de": "PARA" },
  "description": {
    "en": "Notes by Projects, Areas, Resources and Archive, with an inbox and a journal.",
    "de": "Notizen nach Projekten, Bereichen, Ressourcen und Archiv, mit Posteingang und Tagebuch."
  },
  "languages": ["en", "de"],
  "roles": {
    "inbox": { "path": { "en": "Inbox", "de": "Posteingang" } },
    "journal": { "path": { "en": "Journal", "de": "Tagebuch" } },
    "templates": { "path": { "en": "Templates", "de": "Vorlagen" } },
    "attachments": { "path": { "en": "Attachments", "de": "Anhänge" } },
    "projects": { "path": { "en": "Projects", "de": "Projekte" } },
    "areas": { "path": { "en": "Areas", "de": "Bereiche" } },
    "resources": { "path": { "en": "Resources", "de": "Ressourcen" } },
    "archive": { "path": { "en": "Archive", "de": "Archiv" } },
    "clippings": {
      "path": { "en": "Clippings", "de": "Ausschnitte" },
      "below": "resources"
    }
  },
  "files": {},
  "templates": [
    { "asset": "templates/Note.md", "name": { "en": "Note.md", "de": "Notiz.md" } },
    { "asset": "templates/Meeting.md", "name": { "en": "Meeting.md", "de": "Besprechung.md" } },
    { "asset": "templates/Decision.md", "name": { "en": "Decision.md", "de": "Entscheidung.md" } },
    { "asset": "templates/Recipe.md", "name": { "en": "Recipe.md", "de": "Rezept.md" } }
  ],
  "agents": {
    "asset": "AGENTS.md",
    "headings": ["## PARA vault", "## PARA-Vault"]
  },
  "welcome": { "asset": "Welcome.md", "name": { "en": "Welcome.md", "de": "Willkommen.md" } },
  "skills": [
    "vault-setup",
    "vault-inbox",
    "vault-clip",
    "vault-summarize",
    "vault-meeting",
    "vault-decision",
    "vault-weekly-review",
    "vault-recipe",
    "vault-pdf"
  ]
}
```

- `schemaVersion` is the version of the manifest format, `version` the version of this profile. Both
  are integers.
- `roles`: the key is the role of [ADR 0007](0007-vault-configuration-in-nixe.md). `path` is the
  folder name per language. An own role (not a standard role) also needs `description` per
  language, as in the vault configuration.
- `below` names another role. The folder then lies inside the folder that role has in the vault
  (from this profile or one applied before), so `clippings` follows a renamed `resources`.
- `belowIfPresent` is the same, but only when the vault already has that role; otherwise `path`
  stands alone. It carries an own `path` for that case. The school profile uses it:

  ```json
  "subjects": {
    "path": { "en": "Subjects", "de": "." },
    "belowIfPresent": { "role": "areas", "path": { "en": "School", "de": "Schule" } }
  }
  ```

  This is the rule "in a PARA vault the school is one area" as data. The teacher profile does the
  same with `teaching`.
- `files`: file roles (`school-profile`, `teacher-profile`) with `asset` and `name` per language.
- `templates`: copied into the template folder of the vault under `name`.
- `agents` is the profile section of the rules file (next section). No key of the manifest names an
  agent or a harness. `agents.headings` are all headings the section ever had, so an existing
  section is found and not added twice.
- `welcome` is the note a new vault opens on (#1100). It is optional.
- `skills` are installed by the caller, never by the engine.
- A language that `languages` lacks: the English names and assets are used, `language` of the vault
  is set to the code that was asked for, and the report says so.

The JSON Schema `schemas/vault-profile.schema.json` is the definition. Every built-in manifest
validates against it in a test.

### The rules file is `AGENTS.md`

The rules for agents are independent of the harness: they go to `AGENTS.md` in the vault root.

- **A new vault** gets `AGENTS.md` with the core block between `<!-- vault-core:start -->` and
  `<!-- vault-core:end -->`, then the profile sections, then the heading "Vault-specific rules" for
  the user's own text. It also gets a `CLAUDE.md` that holds one line, the import `@AGENTS.md`, so
  Claude Code reads the same rules. No rule text is ever written twice.
- **A vault that has `AGENTS.md`**: the block and the sections are written there. An existing
  `CLAUDE.md` is left as it is; when it lacks the import, the report says so.
- **A vault that has only `CLAUDE.md`** (set up before this ADR): the engine keeps writing there
  and moves nothing, because the file holds the user's own rules. The report names the file.
  Moving its content to `AGENTS.md` and leaving the import behind is a step the user starts
  (`/vault-setup update` offers it); it is its own piece of work, not part of `apply`.
- The texts of the core block and the sections name no agent. Where a path differs by harness (the
  folder of the installed skills), the text names the skill, not the path.

### Where the profiles come from

- **Built in.** The folder `src-tauri/profiles/` is embedded in the binary at compile time. The
  app on the desktop, the app on iOS and the `nixe` command line then have the same profiles
  without a resource path, and a profile can never be newer or older than the code that applies it.
- **Own profiles** come later (#1095) from a folder in the app data directory. The ids of the
  built-in profiles are reserved: an own profile with such an id is refused with a message, it does
  not replace the built-in one. A copy gets a new id.
- A profile from outside is data only. Nothing in a manifest is executed. What a fetched profile may
  bring is decided in an ADR of its own before #1095 is built.

### The core applies a profile

A module of the core (`src-tauri/src/vault/profile.rs`) loads the profiles and applies one:
`apply(profile, language, folder)`.

- It creates the folders of the roles, merges `folders`, `files` and `templates.folder` into
  `.nixe/config.json` through the writer of `config.rs`, copies the templates, the profile file and
  the welcome note, and writes the rules file (`AGENTS.md`, see above): the core block between its
  markers, then the profile section unless one of `agents.headings` exists.
- **Nothing that exists is replaced.** An existing config entry, folder, file or section is kept.
  Each path is reported as `created` or `kept`.
- The rules of the vault stay code, because they hold for every profile: one language per vault
  (another one is refused), `attachments` is never the inbox folder, and the role rules of #438.
- Profiles combine by applying one after the other. Two profiles that give the same role the same
  meaning share it (`sources`, `templates`).
- The module starts no process and uses no desktop-only crate, so it is part of the iOS build.
- A dry run returns the report without writing; "New vault" shows it as a preview.

The `nixe` command line exposes it: `nixe vault profiles [--json]` and
`nixe vault setup <profile> [--language <code>] [--vault <folder>]` (#1098). Tauri commands expose
it to the frontend (#1099).

Installing the skills is a separate step of the caller (`npx skills add GravionLabs/nixe --skill …`),
on the desktop only.

### `vault-setup` calls `nixe`

The owner decided on 2026-12-06: `/vault-setup <profile>` calls `nixe vault setup` and then
installs the skills of the profile, whose list it reads from `nixe vault profiles --json` (#1087).
The code of `Invoke-VaultSetup.ps1` that applied a profile is removed, with the old assets.

- There is one implementation. A profile set up in the app and one set up by the skill cannot
  differ.
- The skill probes the usage (`nixe vault --help` has the line `nixe vault setup <profile>`).
  `nixe` missing or too old: the skill says to install or update Nixe and stops; nothing is
  written. This is what `vault-pdf` does for `nixe export`.
- `role` and `update` stay in the script.

Until #1087 is merged the script keeps its own assets. A test keeps them equal to the manifests
(#1085), and the engine is tested against vaults the script produced (#1086).

### The vault records its profiles

`apply` writes the applied profiles and their versions into `.nixe/config.json`:

```json
{ "profiles": { "para": 1, "school": 1 } }
```

- An older Nixe keeps the key, because unknown keys are kept ([ADR 0007](0007-vault-configuration-in-nixe.md));
  `schemaVersion` of the configuration does not change.
- Applying a newer version of a profile is the same `apply`: it adds the roles, templates and files
  the vault lacks and raises the number. It never renames, replaces or removes what the vault has,
  so a change the user made survives. A profile version that needs more than adding gets a
  migration of its own, written when it is needed.
- A vault without the key (set up before this ADR) is not guessed at. `apply` adds the key for the
  profile it applies.

## Consequences

- A new vault type is a folder of data and needs no code.
- A vault works with every agent that reads `AGENTS.md`; Claude Code reads it through the import.
- Old vaults keep their rules in `CLAUDE.md` until their owner moves them, so for a while there are
  two layouts and the skills must find the rules file in either.
- The app can create a vault of a type on every platform, without PowerShell and without a
  terminal.
- The vault template repositories have no task left and are retired.
- `/vault-setup <profile>` needs an installed Nixe of a minimum version. Someone who uses the
  skills with another editor and without Nixe can no longer set a profile up with the skill; the
  roles can still be set by hand or with `/vault-setup role`.
- A new or changed profile reaches users with a Nixe release, not with a skill update.
- The binary grows by the profile assets, a few dozen small text files.
- The manifest format is a contract once own profiles exist. `schemaVersion` is there for that; the
  format should be changed freely only until #1095.
- For a while (#1085 to #1087) the profile data exists twice, guarded by a test.

## Alternatives

- **Keep the script, add a second implementation in the core.** `/vault-setup` keeps working
  without Nixe. Two implementations of the same merge rules, in PowerShell and Rust, kept equal by a
  comparison test for good. Not taken (owner, 2026-12-06).
- **Keep only the script and let the app start it.** One implementation, no Rust work. It does not
  run on iOS and needs `pwsh` on every desktop; "New vault" would depend on a terminal. Not taken.
- **Manifests in the skill folder of `vault-setup`.** `npx skills` copies only a skill folder, so
  the skill would have its data with it. The app would then read its profiles from a skill, and the
  school and teacher assets live in other skills. With `vault-setup` calling `nixe` the skill no
  longer needs the data. Not taken.
- **Bundle the profiles as Tauri resources instead of embedding them.** They could be replaced
  without a rebuild. The command line and iOS each resolve resources differently, and a profile
  could then mismatch the code. Not taken; own profiles cover the wish to change one.
- **GitHub template repositories, one per type.** One click to a ready vault. Each is a snapshot
  that goes stale, a template cannot combine types or choose a language, and it does not help in
  the app. Not taken (owner, 2026-12-06).
- **Keep the rules in `CLAUDE.md`.** No change for existing vaults. Agents other than Claude Code
  do not read the file, and the manifest would name one harness. Not taken.
- **Write the rules to both files.** Every agent finds its file without an import. Two copies that
  the user edits drift apart. Not taken; the one-line import does the same without a copy.
- **YAML or TOML for the manifest.** Easier to write by hand. JSON matches `.nixe/config.json`, has
  the schema tooling already planned for the configuration editor (#1090), and the same editor can
  serve both. Not taken.
