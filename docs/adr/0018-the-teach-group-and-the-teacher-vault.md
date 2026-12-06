# ADR 0018: The teach group and the teacher vault

- Status: Accepted
- Date: 2026-12-06
- Issues: #1073 (Feature #1072)
- Builds on: [ADR 0007](0007-vault-configuration-in-nixe.md)

## Context

The group `school` serves a pupil: transcribe class material, summarize it, practise, prepare for
an exam. A teacher has the mirror tasks: analyse a topic, plan a unit and its lessons, make
worksheets at several levels, set a class test with a marking scheme.

A teacher who installs `school` gets pupil skills: solutions collapsed for self-study, a study
plan, flashcards. A teacher vault also holds material of another kind. It is reused every school
year, it is printed and handed out, and it touches the data of minors.

The choices below are hard to reverse once vaults exist, because they fix folder roles, file names
and what a note may hold. They are recorded before the skills are written. The vault and school
groups were decided in GravionLabs/skills#923; the teacher skills were planned there as
GravionLabs/skills#1528 and are built here.

The workflow of lehrer-tools/lehrer-agent was compared for ideas (consult first, propose variants,
then write). That repository has no license, so no text and no code is taken from it.

## Decision

### A group of its own

The teacher skills are the group `teach` in `skills/teach/`, beside `school`: `teach-summary`,
`teach-unit`, `teach-lesson`, `teach-worksheet`, `teach-exam`. Groups are flat, one folder each.
`teach` builds on `vault` as `school` does: `vault-inbox` files scans, `vault-pdf` prints.

`teach-summary` owns what the group shares, as `school-summary` does for `school`: the reference
`references/teach-vault.md` that every skill of the group reads, and the profile assets.

### Roles

`.nixe/config.json` gets these roles for the profile `teacher`:

| Role          | English default | German               | Holds                                                |
| ------------- | --------------- | -------------------- | ---------------------------------------------------- |
| `teaching`    | `Teaching`      | `Unterricht`         | the units, by subject and year                       |
| `sources`     | `Sources`       | `Quellen`            | inside a unit: scans and their transcriptions        |
| `assessments` | `Assessments`   | `Leistungsnachweise` | class tests with marking scheme and grade scale      |
| `curricula`   | `Curricula`     | `Lehrpläne`          | the curriculum framework and the school-internal plan |
| `classes`     | `Classes`       | `Lerngruppen`        | one folder per class with a log                      |
| `templates`   | `Templates`     | `Vorlagen`           | the templates for lesson, worksheet and test         |

The file role `files.teacher-profile` names the profile file: `Teacher.md`, German `Lehrkraft.md`.
It is never `Profile.md`, because that name marks a school vault for the tools that detect the
vault type. The templates are `Lesson.md`, `Worksheet.md`, `Test.md`, German `Stunde.md`,
`Arbeitsblatt.md`, `Klassenarbeit.md`.

`sources` and `templates` have the same name and meaning as in the school profile, so one vault can
hold both profiles. On a vault with the role `areas` (PARA) `teaching` lies below it
(`Areas/Teaching`, `Bereiche/Unterricht`), as `subjects` does for school.

### Material is filed by subject and year, not by class

A unit is `<teaching>/<Subject>/<Year>/<Unit>/` with its `sources`, lesson plans and worksheets
inside. `<classes>/<Class>/` holds only a log that links to the units and says what was held. So a
unit is reused the next school year without copying, and two parallel classes share one unit.

### Task sheet and solution sheet are two notes

A sheet for pupils and its solutions are separate notes with name patterns per language (defined in
`teach-vault.md`). They are printed separately, and a solution must not reach the class copy by
mistake. `vault-pdf` reports the two sets apart ("for pupils", "for the teacher").

### Output is Markdown, print is PDF

The skills write Markdown notes. Print goes through `vault-pdf` and `nixe export`. What a sheet
needs on paper (header line, answer lines, points column) is Markdown of the note.

### No data of single pupils

No note holds a pupil's name, grade or diagnosis. A class is described as a group only (size,
level, what it has covered). `vault-inbox` does not transcribe a scan that shows pupil work or a
class list; it says so and leaves the scan in the inbox. The rule is in `teach-vault.md` and in the
teacher section of `CLAUDE.md`.

### Curricula are imported, not shipped

The teacher imports the own curriculum, the framework and the school-internal plan, into the role
`curricula` as Markdown notes with source and school year in the frontmatter. The school-internal
plan wins over the framework. No curriculum and no school law is shipped with the skills.

### Textbooks: only what the teacher scans

Textbook content comes only from pages the teacher scans or photographs into the inbox. A page is
cited (book, page) and not reproduced in anything that is handed out. No skill reads or decrypts
the offline books of a publisher app. The spike #1082
([`docs/spikes/textbook-publisher-apps.md`](../spikes/textbook-publisher-apps.md)) checked whether an
allowed way to their content exists: none is shown to exist that the terms allow and that delivers
text, and reading the offline data is not allowed by the terms of Klett and Cornelsen. The result:
this decision stays (scans only); asking the publishers for a permission or an interface is an
optional, human-led step.

### Languages

English and German assets, as for `school`. The asset files keep English names in both languages;
the profile gives them their names in the vault. The German terms (Anforderungsbereiche,
Erwartungshorizont, Notenschlüssel) are in the German assets.

## Consequences

- A teacher gets skills that fit the task instead of pupil skills turned around.
- Units survive the school year. The price is one more level of folders and a log per class that
  the skills have to keep.
- The vault can be shared with a colleague or synced to a private Git host without a data
  protection problem from the notes themselves. Grading and individual support cannot be done in
  it.
- A third profile makes the combining rules of `vault-setup` longer; #1083 turns them into data.
- Without shipped curricula the first use needs an import step by the teacher.

## Alternatives

- **A sub-group `vault/teach`.** Groups are flat folders; a nested group would be the only one and
  would need special handling in every list. Not taken.
- **Extend `school` with a teacher mode.** One group, fewer names. Every skill would branch on the
  mode, and the pupil and teacher rules (solutions shown or separate, study plan or lesson plan)
  contradict each other in one text. Not taken.
- **File material by class.** It matches the timetable. The same unit would be copied for every
  class and every year and would drift. Not taken; the class log covers what was held.
- **Ship the curricula of the federal states.** They differ by state, school type and year, change,
  and the school-internal plan overrides them anyway. Not taken.
- **Word output.** Many schools exchange `.docx`. It needs a second renderer beside `nixe export`.
  Left for a Feature of its own.
- **Read the publisher apps.** Convenient for the teacher. Circumventing a technical protection is
  not built; an allowed way is the question of #1082.
