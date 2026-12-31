---
name: vault-setup
description: 'Set up a notes vault from a profile (PARA, school, teacher), set folder roles, or update its skills and core rules. Use for "/vault-setup para", "/vault-setup role" or "/vault-setup update".'
argument-hint: 'setup <profile> [-Language <code>] | role <name> <path> [description] | update'
---

# vault-setup

Arguments: `$ARGUMENTS`. With an argument the skill runs without a question; Nixe calls it the same way. Run the script from the vault root (or pass `-Vault <root>`); paths are relative to this skill's folder:

```powershell
pwsh scripts/Invoke-VaultSetup.ps1 setup <profile> [-Language <code>] -Vault <root>
pwsh scripts/Invoke-VaultSetup.ps1 role <name> <path> [description] -Vault <root>
pwsh scripts/Invoke-VaultSetup.ps1 role -List -Vault <root>
pwsh scripts/Invoke-VaultSetup.ps1 role -Remove <name> -Vault <root>
pwsh scripts/Invoke-VaultSetup.ps1 update [-Yes] [-MoveRules] -Vault <root>
```

Without an argument ask which of the three the user wants (profile and language for `setup`; the profiles from `nixe vault profiles`). Relay the script's summary with its warnings. If the script stops, relay its message and end.

## setup `<profile> [-Language <code>]`

`setup` needs Nixe 1.26.0 or newer (the command line of GravionLabs/nixe); the profiles are its data, `nixe vault profiles` lists them. What a profile contains is in [docs/vault-profiles.md](https://github.com/GravionLabs/nixe/blob/main/docs/vault-profiles.md), not here.

## role

`role <name> <path> [description]` sets or changes a role and creates the folder. `-List` prints name, path and description; `-Remove <name>` removes the role, the folder stays.

## update

- If the summary lists `copy <old> → <new>`, ask the user once (name the copies) and on yes run `update -Yes`. A copy marked `kept: not committed` stays: do not say Git has it. On no do nothing; the next `update` asks again.
- If the summary offers to move the rules to `AGENTS.md`, ask the user once and on yes run `update -MoveRules`.
- Summarize what changed, each replaced copy by name. No commit: the user (or Nixe's Git sync) commits.
