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

## School area

The school area collects a pupil's class material and turns it into study material: summaries, timelines, exercises, flashcards and mock exams. It is the folder of the `subjects` role, together with the exam notes in `exams`; in a school-only vault it can be the whole vault.

The rules below apply only in the school area; other notes follow the rest of this file.

- Read the profile file (`files.school-profile`) before every job; level, length and task formats follow grade and school type. Missing facts: ask and add them to the profile.
- Folders only through the roles of `.nixe/config.json`: `<subjects>/<Subject>/<Topic>/` with the `sources` folder inside, exams in `exams`.
- Study material rests on the transcriptions in the sources folder. Additions are marked `> [!info] Addition (not from class)`; invent nothing.
- Transcribe verbatim with the page per photo; mark `[illegible]` and `[?]`, never guess. Never delete or change filed originals (only `/vault-inbox` converts and moves inbox files, after your approval), never overwrite a note.
- Solutions in a collapsed callout (`> [!success]- Solution`), formulas as LaTeX, diagrams as Mermaid.

| Command | Purpose |
| --- | --- |
| `/vault-inbox` | propose the import of the inbox, transcribe and file what you approve |
| `/school-summary <topic>` | summary of a topic |
| `/school-timeline <topic>` | timeline of a topic |
| `/school-exercises <topic>` | exercises with solutions |
| `/school-flashcards <topic>` | flashcards for the Spaced Repetition plugin |
| `/school-exam <subject> <date> <topics>` | exam note with study plan and mock exam |
