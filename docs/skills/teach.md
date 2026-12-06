# Group `teach`

Skills of the `teach` group and what each one does. Read before changing a skill of this group. Decision: [ADR 0018](../adr/0018-the-teach-group-and-the-teacher-vault.md).

The group serves a teacher and builds on the `vault` group (`vault-inbox` transcribes and files scans; `Get-VaultRoles.ps1` resolves the roles). Every skill reads `teach-summary/references/teach-vault.md`: the roles (`teaching`, `sources` inside a unit, `assessments`, `curricula`, `classes`, `templates`; a unit is `<teaching>/<Subject>/<Year>/<Unit>/`), the profile file (`files.teacher-profile`, `Teacher.md`, German `Lehrkraft.md`, never `Profile.md`: state, school type, subjects, a table of classes with subject, year, level, textbook and lessons per week, preferences), the file name patterns per language and the rules of every note. Notes are written in the vault's `language`; frontmatter keys stay English. No pupil names, grades or diagnoses; a textbook page is cited, not reproduced; a sheet for pupils and its solutions are two notes; a note is never deleted or overwritten; additions beyond the sources are marked.

`teach-summary` (subject analysis of a topic from the transcriptions of its sources: content in order, terms, prerequisites, typical pupil errors, link to the curriculum note, open points; an existing note is extended; owns the shared reference and the profile assets `assets/en|de/`: `Profile.md`, `CLAUDE-teacher.md`, `folders.json` with the roles, and the templates `Lesson.md`, `Worksheet.md`, `Test.md`; `vault-setup` gives them their names in the vault).

`teach-unit <subject> <year> <unit> [weeks|lessons]` (plans a unit: goals and competences with the link to the curriculum note, prerequisites, a table of lessons with goal, material from the sources (book, page) and homework, the planned assessment and the points where levels differ; without a curriculum note it says so and invents no reference; a consultation: it reads the sources, offers two or three concrete variants and writes `<Unit> - Unit plan.md` only after the teacher chose; a preference shown twice goes into the teacher profile; an existing plan is extended, lessons held in the `classes` log stay; no calendar, no lesson plans).

## Install and tests

The group lives in `skills/teach/` and installs with `npx skills add GravionLabs/nixe --skill teach-summary -y` (likewise `--skill teach-unit`). The tests are `test/skills/teach/` (run by `pnpm test`; they need `pwsh`). The trigger evals are in `evals/` (`evals/README.md`).
