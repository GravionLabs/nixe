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

## School area

The school area collects a pupil's class material and turns it into study material: summaries, timelines, exercises, flashcards and mock exams. It is the folder of the `subjects` role, together with the exam notes in `exams`; in a school-only vault it can be the whole vault.

The rules below apply only in the school area; other notes follow the rest of this file.

- Study material rests on the transcriptions in the sources folder. Additions are marked `> [!info] Addition (not from class)`; invent nothing.
- Transcribe verbatim with the page per photo; mark `[illegible]` and `[?]`, never guess. Never delete or change filed originals (only `/vault-inbox` converts and moves inbox files, after your approval).
