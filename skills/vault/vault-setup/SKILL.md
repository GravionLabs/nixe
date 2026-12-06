---
name: vault-setup
description: 'Set up a notes vault as a PARA, school or teacher vault (folders, language, templates, skills), set folder roles, and update the skills and core rules. Use for "/vault-setup para", "/vault-setup school", "/vault-setup teacher", "/vault-setup role" or "/vault-setup update".'
argument-hint: 'setup <profile> [-Language en|de] | role <name> <path> [description] | update'
---

# vault-setup

Arguments: `$ARGUMENTS`. With an argument the skill runs without a question; Nixe calls it the same way. Run the script from the vault root (or pass `-Vault <root>`); paths are relative to this skill's folder:

```powershell
pwsh scripts/Invoke-VaultSetup.ps1 setup <profile> [-Language en|de] -Vault <root>
pwsh scripts/Invoke-VaultSetup.ps1 role <name> <path> [description] -Vault <root>
pwsh scripts/Invoke-VaultSetup.ps1 role -List -Vault <root>
pwsh scripts/Invoke-VaultSetup.ps1 role -Remove <name> -Vault <root>
pwsh scripts/Invoke-VaultSetup.ps1 update [-Yes] [-MoveRules] -Vault <root>
```

Without an argument ask which of the four the user wants (profile and language for `setup`; the profiles from `nixe vault profiles`). Relay the script's summary.

## setup `<profile> [--language <code>]`

`setup` needs Nixe 1.26.0 or newer (the command line of GravionLabs/nixe); the profiles are its data, `nixe vault profiles` lists them (`para`, `school`, `teacher`).

1. **Check Nixe** in two steps that never start the app: `nixe export --help` (every Nixe since 1.16 knows `export`; it prints the usage, exit 2, no window), then `nixe version` against the minimum 1.26.0, the release with `nixe vault setup <profile>` and `nixe version`. `nixe` missing, no line `nixe version` in the usage or a version below 1.26.0: say to install or update Nixe and stop; the script does it and writes nothing then. `nixe vault --help` is no probe: an older Nixe starts its window for it.
2. Calls `nixe vault setup <profile> [--language <code>] --vault <root>` and relays its report (`created`, `kept`, `updated`, notes). Nixe writes `.nixe/config.json`, the folders, the templates, the profile file and the rules file; it never overwrites a note and refuses another language than the vault's (relay the message; nothing is written).
3. Installs the skills of the profile as a project install: `npx skills add GravionLabs/nixe --skill … -y`, the list from `nixe vault profiles --json`; `skills-lock.json` stays. Without `npx` a warning, the rest is done.

What a profile contains is in [docs/vault-profiles.md](https://github.com/GravionLabs/nixe/blob/main/docs/vault-profiles.md), not here.

## role

`role <name> <path> [description]` sets or changes a role and creates the folder. Rules as in Nixe (GravionLabs/nixe#438): the name is unique (lower case, digits, `-`), one role per folder, the path is inside the vault, an own role (not one of the standard roles in `../vault-inbox/references/vault-config.md`) needs a description. `-List` prints name, path and description; `-Remove <name>` removes the role, the folder stays.

`attachments` and `inbox` are never the same folder (an unset role counts with its English default): `setup` and `role` refuse it. A vault that already has it (e.g. imported from `attachmentFolderPath` of `.obsidian/app.json`) gets a warning with the proposal `role attachments <Anhänge|Attachments>`: relay it.

## update

1. Moves the source (GravionLabs/nixe#1069): reads `skills-lock.json`; every skill of `assets/skills.json` whose source is `GravionLabs/skills` is installed again with `npx skills add GravionLabs/nixe --skill <name> -y`, one skill per call, and listed as `moved skill <name>`. A skill the new source lacks is reported (`not moved`) and stays installed. Other skills and sources stay as they are. The step finds nothing to do once the lock has no old entry, so a second `update` says nothing about it. Without `npx` it is skipped with the usual warning. See [references/source-move.md](references/source-move.md).
2. Replaces committed copies of the old template skills (GravionLabs/nixe#1132): directories of `.claude/skills/` and `.agents/skills/` whose `name:` in `SKILL.md` is in `assets/legacy-copies.json` (`inbox` → `vault-inbox`, `klausur` → `school-exam`, `vault-pdf` → `vault-pdf`, …) and that are not in `skills-lock.json`. The script lists them as `copy <old> → <new>`; without `-Yes` it changes nothing. Ask the user once (name the copies; only a copy that is committed and clean in a Git vault is removed, it stays in Git; the script lists any other as `kept: not committed` and leaves it, so do not claim Git has it) and on yes run `update -Yes`: each new skill is installed with `npx skills add GravionLabs/nixe --skill <new> -y`, then the old directory is removed if it is committed and clean (else `kept: not committed`); a failing removal is `not removed: <reason>` and the rest of `update` runs; a copy whose install failed stays (`not replaced`). On no do nothing; the next `update` asks again. Other names and skills of the lock are never touched. See [references/source-move.md](references/source-move.md).
3. `npx skills check`, then `npx skills update`.
4. Moves the rules (GravionLabs/nixe#1104): a vault set up before the profiles keeps them in `CLAUDE.md`, which only Claude Code reads. With rules in `CLAUDE.md` and no `AGENTS.md` the script reports the offer; ask the user once and on yes run `update -MoveRules`: `CLAUDE.md` becomes `AGENTS.md` (`git mv` in a Git repository, else a rename; the text is unchanged) and a new `CLAUDE.md` holds the one line `@AGENTS.md`. Rule text in both files (no import): nothing is moved, the report says to merge them by hand. With the import there is nothing to do and nothing is reported.
5. Replaces the core block of the rules file (`AGENTS.md`, or `CLAUDE.md` in a vault that has not moved its rules) from `assets/core/CLAUDE-core.md`: a missing block is inserted at the top, a changed one replaced, the text outside the markers (the vault's own "Vault-specific rules") stays unchanged.
6. Summarize what changed, each replaced copy by name. No commit: the user (or Nixe's Git sync) commits.

## Rules

- The core block contains the rule: read the folder roles in `.nixe/config.json`, file notes only into a folder with a role.
- Never delete or overwrite a note; never commit.
