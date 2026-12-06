# Vault

<!-- vault-core:start -->
## Vault core rules

- Read the folder roles in `.nixe/config.json` (`folders`; `pwsh .claude/skills/vault-inbox/scripts/Get-VaultRoles.ps1`) and file notes only into a folder with a role. A note that fits no role stays in the inbox, with a reason.
- Write notes in the vault's `language` (a note's `lang` wins); frontmatter keys stay English.
- Never delete or overwrite a note; append, or ask.
- Use plain Markdown and `[[wikilinks]]`; no feature that only one editor offers.
- Do not commit: the user (or the Git sync of the app) commits.
- Skills and this block are updated with `/vault-setup update`; write your own rules below, in "Vault-specific rules".
<!-- vault-core:end -->

## Vault-specific rules

## PARA vault

Notes are organized as PARA: projects (with an end), areas (ongoing), resources (reference), archive (finished).

- New material lands in the inbox; `/vault-inbox` proposes targets by the roles and files what you approve.
- A note belongs to one project or area; link the rest with `[[wikilinks]]`.
- Finished projects move to the archive, never get deleted.

| Command | Purpose |
| --- | --- |
| `/vault-inbox` | propose the import of the inbox, file what you approve |
| `/vault-clip <url>` | clip a page |
| `/vault-summarize <source>` | structured summary |
| `/vault-meeting` | meeting note with action items |
| `/vault-decision` | decision record |
| `/vault-weekly-review` | weekly review |
| `/vault-recipe <source>` | recipe note (needs the role `recipes`) |
| `/vault-setup role <name> <path> [description]` | set a folder role |

## Teaching area

The teaching area collects a teacher's material for units, lessons, worksheets and tests. It is the folder of the `teaching` role, together with the notes in `assessments`, `curricula` and `classes`.

The rules below apply only in the teaching area; other notes follow the rest of this file.

- Read the profile file (`files.teacher-profile`) before every job; level, length and task formats follow it. Missing facts: ask and add them to the profile.
- Folders only through the roles of `.nixe/config.json`: `<teaching>/<Subject>/<Year>/<Unit>/` with the `sources` folder inside, tests in `assessments`, curricula in `curricula`, one log per class in `classes`.
- Material rests on the transcriptions in the sources folder. Additions are marked `> [!info] Addition (not from the sources)`; invent nothing.
- No pupil names, grades or diagnoses in any note; describe a class as a group only. Do not transcribe a scan that shows pupil work or a class list.
- Cite a textbook page (book, page), do not reproduce it in anything handed out. A sheet for pupils and its solutions are two notes.
- Never delete or overwrite a note; never change filed originals.

| Command | Purpose |
| --- | --- |
| `/vault-inbox` | propose the import of the inbox, transcribe and file what you approve |
| `/teach-summary <unit or topic>` | subject analysis of a topic |
