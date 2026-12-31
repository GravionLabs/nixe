---
name: vault-profile
description: 'Write an own vault profile, a new vault type for "New vault" in Nixe, from a description. Use for "/vault-profile" or "I want my own vault type"; to set up a vault from a profile use vault-setup.'
argument-hint: '[<description of the vault>]'
---

# vault-profile

Arguments: `$ARGUMENTS`, the kind of vault that is wanted. Writes a new profile into the folder of own profiles of Nixe. It never writes into a vault and never changes a built-in profile (`para`, `school`, `teacher`) or an own profile that exists. Paths below are relative to this skill's folder.

## 1. Check Nixe

```powershell
pwsh scripts/Invoke-VaultProfile.ps1 check
```

Needs Nixe 1.28.0 or newer. If the script stops, relay its message and end. Else it prints the folder of own profiles and the ids that are taken.

## 2. Ask

Ask for what the description does not answer:

- the purpose of the vault and who uses it;
- the languages (English is always one; usually `en` and the user's);
- the folders and the notes the user expects.

## 3. Propose and wait

Read [references/format.md](references/format.md) and [references/example/](references/example/profile.json). Show the plan before writing:

- the id (not taken) and the name;
- the roles: standard roles first, own roles with a description, each with its folder name per language;
- the file roles, the templates, the headings of the rules section and the welcome note.

Write nothing before the user approves.

## 4. Write and check

Write `profile.json` and `assets/<language>/…` (the rules section `AGENTS.md`, the welcome note, the templates) into a new temporary folder outside every vault, then:

```powershell
pwsh scripts/Invoke-VaultProfile.ps1 install <temporary folder>
```

On a fault fix the temporary folder and run `install` again. Never write into the profiles folder by hand.

## 5. Report

Name the profile folder, the folders and files of the dry run, and that "New vault" in Nixe now offers the profile (`nixe vault setup <id> --vault <new folder>` on the command line). Do not run the setup yourself.
