# Group `school`

Skills of the `school` group and what each one does. Read before changing a skill of this group.

The group builds on the `vault` group (`vault-inbox` transcribes and files photos; `Get-VaultRoles.ps1` resolves the roles). All five skills read `school-summary/references/school-vault.md`: roles (`inbox`, `subjects`, `sources`, `exams`, `templates`; a topic is `<subjects>/<Subject>/<Topic>/` with the `sources` folder inside), the profile file (`files.school-profile`, fallback `files.profile`, default `Profile.md`; `name`, `grade`, `school_type`, `state`, subjects table; German spellings read too), file name patterns per language, and the rules of every note. Notes are written in the vault's `language` (a note's `lang` wins), default English; frontmatter keys stay English. Never delete or overwrite a note; solutions collapsed; additions beyond the class sources are marked.

`school-summary` (study summary of a topic; owns the shared reference; the profile files and the exam template are in the manifest of the profile `school` ([vault-profiles.md](../vault-profiles.md)), which `nixe vault setup school` applies), `school-timeline` (Mermaid timeline plus event table), `school-exercises` (exercises by difficulty level with collapsed solutions; further rounds are appended), `school-flashcards` (cards for the Spaced Repetition plugin; only new cards are appended), `school-exam` (exam note from the template with study plan, mock exam with collapsed marking scheme).

Every skill has an `argument-hint` and an `EXAMPLES.md`, by the convention in [vault.md](vault.md#arguments-and-examples).

## Install and tests

The group lives in `skills/school/` and installs with `npx skills add GravionLabs/nixe --skill school-summary -y` (or through `/vault-setup school`). The tests are `test/skills/school/` (run by `pnpm test`; they need `pwsh`). The evals of all three groups (`vault`, `school`, `teach`) are in `evals/` (`evals/README.md`).
