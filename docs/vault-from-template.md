# Moving a vault that was made from a template

The vault template repositories (`obsidian-vault-template`, `schule-vault-template`,
`lehrer-vault-template`) are retired. A new vault is created in Nixe with "New vault…" and a
[profile](vault-profiles.md). This guide is for a vault that already exists and still has the skill
copies of a template: committed folders in `.claude/skills/` and no `skills-lock.json`.

Needed: Nixe 1.26.0 or newer, Node.js (`npx`), PowerShell 7 (`pwsh`) and Claude Code or another
agent that runs skills. Notes and folders stay where they are.

## 1. Start clean

Commit everything in the vault. `update` removes an old skill copy only when it is committed and
unchanged, so Git can bring it back.

## 2. Install `vault-setup` and update

In the vault folder:

```bash
npx skills add GravionLabs/nixe --skill vault-setup -y
```

Then, in the agent: `/vault-setup update`. It lists the old copies (`copy <old> → <new>`) and asks
once before it replaces them. It also writes the core rules into `CLAUDE.md` (or `AGENTS.md`), even
when you say no to the copies, and offers to move the rules to `AGENTS.md`.

Do **not** run `/vault-setup <profile>` first: the profile uses the folder names of its language, so
a vault whose folders have other names gets a second set next to them. To see what a profile would
add, run `nixe vault setup <profile> --language <code> --dry-run`.

## 3. Set the language and the folder roles

The skills read `.nixe/config.json` ([ADR 0007](adr/0007-vault-configuration-in-nixe.md)):

- `language`, for example `de`. Without it the skills write English.
- A role for each folder whose name is not the English default (`Inbox`, `Journal`, `Templates`,
  `Attachments`, `Projects`, `Areas`, `Resources`, `Archive`, `Resources/Clippings`).
- `attachments` never points to the inbox folder: the import empties the inbox.
- An own role for what a skill needs, for example `recipes` for `vault-recipe`
  (`/vault-setup role recipes <folder> "<description>"`).

A German school vault with the subject folders in the vault root looks like this:

```json
{
  "schemaVersion": 1,
  "language": "de",
  "folders": {
    "inbox": "Inbox",
    "attachments": "Anhänge",
    "templates": "Vorlagen",
    "subjects": ".",
    "sources": "Quellen",
    "exams": "Klausuren"
  },
  "files": { "school-profile": "Profil.md" }
}
```

## 4. Clean up the old texts

- In the rules file and the README of the vault: the new command names (`/inbox` → `/vault-inbox`,
  `/zusammenfassung` → `/school-summary`, …) and no mention of the template.
- Remove the advice to `git merge` from the template, and the Git remote `template` if there is one:
  a merge brings the old skills back. Skills are updated with `/vault-setup update`.
- The skills write English frontmatter keys. A school vault with German keys (`typ`, `fach`, …) can
  keep its old notes; say so in the rules file and change the keys in the templates.

Then commit.
