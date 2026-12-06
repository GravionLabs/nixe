---
name: vault-setup
description: 'Set up a notes vault as a PARA, school or teacher vault (folders, language, templates, skills), set folder roles, and update the skills and core rules of CLAUDE.md. Use for "/vault-setup para", "/vault-setup school", "/vault-setup teacher", "/vault-setup role" or "/vault-setup update".'
---

# vault-setup

Arguments: `$ARGUMENTS`. With an argument the skill runs without a question; Nixe calls it the same way. Run the script from the vault root (or pass `-Vault <root>`); paths are relative to this skill's folder:

```powershell
pwsh scripts/Invoke-VaultSetup.ps1 setup para|school|teacher [-Language en|de] -Vault <root>
pwsh scripts/Invoke-VaultSetup.ps1 role <name> <path> [description] -Vault <root>
pwsh scripts/Invoke-VaultSetup.ps1 role -List -Vault <root>
pwsh scripts/Invoke-VaultSetup.ps1 role -Remove <name> -Vault <root>
pwsh scripts/Invoke-VaultSetup.ps1 update [-Yes] -Vault <root>
```

Without an argument ask which of the four the user wants (profile and language for `setup`). Relay the script's summary.

## setup `para|school|teacher [--language <code>]`

The profiles combine in one vault with one language: the default is the vault's `language`, else `en`; another language than the vault's is refused (relay the message). `en` and `de` ship. Another code: English folder names and templates, a notice, notes in that language.

1. Installs the profile's skills as a project install: `npx skills add GravionLabs/nixe --skill … -y` (list in `assets/profiles.json`); `skills-lock.json` stays. Without `npx` a warning, the rest runs.
2. Writes `language`, `folders`, `files.school-profile` (school) or `files.teacher-profile` (teacher), `templates.folder` to `.nixe/config.json`. An existing entry of `folders`, `files` or `templates` is kept, a missing one is added. A vault with `files.profile` keeps it as the school profile. school on a vault with the role `areas` (PARA) sets `subjects` to `<areas>/School` (`Schule`) instead of the school default. teacher on such a vault sets `teaching` to `<areas>/Teaching` (`Unterricht`); the teacher profile sits beside the school profile (shared roles `sources` and `templates` keep their value, the profile file is `Teacher.md`/`Lehrkraft.md`, never `Profile.md`).
3. Creates the folders in that language (`Exams/` or `Klausuren/`) and copies the templates (`Templates/Exam.md` or `Vorlagen/Prüfung.md`; PARA: Note, Meeting, Decision, Recipe). school: the profile file from the assets of `school-summary`. teacher: `Lesson.md`, `Worksheet.md`, `Test.md` and the profile file from the assets of `teach-summary`.
4. `CLAUDE.md`: the core block between `<!-- vault-core:start -->` and `<!-- vault-core:end -->`, then the profile section under "Vault-specific rules" (school and teacher: the rules of their area only).

Never overwrites an existing note: existing files are reported as `kept`.

## role

`role <name> <path> [description]` sets or changes a role and creates the folder. Rules as in Nixe (GravionLabs/nixe#438): the name is unique (lower case, digits, `-`), one role per folder, the path is inside the vault, an own role (not one of the standard roles in `../vault-inbox/references/vault-config.md`) needs a description. `-List` prints name, path and description; `-Remove <name>` removes the role, the folder stays.

`attachments` and `inbox` are never the same folder (an unset role counts with its English default): `setup` and `role` refuse it. A vault that already has it (e.g. imported from `attachmentFolderPath` of `.obsidian/app.json`) gets a warning with the proposal `role attachments <Anhänge|Attachments>`: relay it.

## update

1. Moves the source (GravionLabs/nixe#1069): reads `skills-lock.json`; every skill of `assets/profiles.json` (groups `vault` and `school`) whose source is `GravionLabs/skills` is installed again with `npx skills add GravionLabs/nixe --skill <name> -y`, one skill per call, and listed as `moved skill <name>`. A skill the new source lacks is reported (`not moved`) and stays installed. Other skills and sources stay as they are. The step finds nothing to do once the lock has no old entry, so a second `update` says nothing about it. Without `npx` it is skipped with the usual warning. See [references/source-move.md](references/source-move.md).
2. Replaces committed copies of the old template skills (GravionLabs/nixe#1132): directories of `.claude/skills/` and `.agents/skills/` whose `name:` in `SKILL.md` is in `assets/legacy-copies.json` (`inbox` → `vault-inbox`, `klausur` → `school-exam`, `vault-pdf` → `vault-pdf`, …) and that are not in `skills-lock.json`. The script lists them as `copy <old> → <new>`; without `-Yes` it changes nothing. Ask the user once (name the copies; local edits of a copy are replaced, they stay in Git) and on yes run `update -Yes`: each new skill is installed with `npx skills add GravionLabs/nixe --skill <new> -y`, then the old directory is removed; a copy whose install failed stays (`not replaced`). On no do nothing; the next `update` asks again. Other names and skills of the lock are never touched. See [references/source-move.md](references/source-move.md).
3. `npx skills check`, then `npx skills update`.
4. Replaces the core block of `CLAUDE.md` from `assets/core/CLAUDE-core.md`: a missing block is inserted at the top, a changed one replaced, the text outside the markers (the vault's own "Vault-specific rules") stays unchanged.
5. Summarize what changed, each replaced copy by name. No commit: the user (or Nixe's Git sync) commits.

## Rules

- The core block contains the rule: read the folder roles in `.nixe/config.json`, file notes only into a folder with a role.
- Never delete or overwrite a note; never commit.
