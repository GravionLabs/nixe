# Teacher vault: what the teach skills read

Shared by the skills of the group `teach` (`teach-summary` and the skills that follow it). Vault configuration in general: `../vault-inbox/references/vault-config.md` (skill `vault-inbox`).

## Roles

| Role          | Holds                                                 |
| ------------- | ----------------------------------------------------- |
| `teaching`    | the units, by subject and year                        |
| `sources`     | inside a unit: scans and their transcriptions         |
| `assessments` | class tests with marking scheme and grade scale       |
| `curricula`   | the curriculum framework and the school-internal plan |
| `classes`     | one folder per class with a log                       |
| `templates`   | `Lesson.md`, `Worksheet.md`, `Test.md`                |

A unit is `<teaching>/<Subject>/<Year>/<Unit>/`; its sources are in `<unit>/<sources>/`, its lessons and worksheets lie inside the unit. Material is filed by subject and year, not by class, so a unit is reused next year and parallel classes share it. `<classes>/<Class>/` holds only a log that links to units. In a vault with PARA notes `teaching` lies below `areas` (`Areas/Teaching`, `Bereiche/Unterricht`). A missing role resolves to the default; a role whose folder is missing is reported, never created silently.

## Profile

`files.teacher-profile` (the profile `teacher` of Nixe creates it, `nixe vault profiles`; English `Teacher.md`, German `Lehrkraft.md`; never `Profile.md`, that name marks a school vault) holds the frontmatter `state`, `school_type`, `subjects` and a table of the classes: class, subject, year, level, textbook, lessons per week. A section for preferences holds test length, task formats and what the teacher wants in a sheet. Read it before every job: level, length and task formats follow it. A field needed for the job is missing: ask and add it to the profile (append, never overwrite other text).

## Language and file names

Notes are written in the vault's `language` (a note's `lang` frontmatter wins). Frontmatter keys stay English. File names:

| Note              | English                         | German                            |
| ----------------- | ------------------------------- | --------------------------------- |
| transcription     | `<Unit> - Transcription.md`     | `<Einheit> – Transkription.md`    |
| subject analysis  | `<Unit> - Analysis.md`          | `<Einheit> – Sachanalyse.md`      |
| unit plan         | `<Unit> - Unit plan.md`         | `<Einheit> – Unterrichtsreihe.md` |
| lesson            | `<Unit> - Lesson <n>.md`        | `<Einheit> – Stunde <n>.md`       |
| worksheet         | `<Unit> - Worksheet <n>.md`     | `<Einheit> – Arbeitsblatt <n>.md` |
| worksheet solution| `<Unit> - Worksheet <n> - Solution.md` | `<Einheit> – Arbeitsblatt <n> – Lösung.md` |
| test              | `<yyyy-mm-dd> <Subject> <Year> - Test.md` | `<JJJJ-MM-TT> <Fach> <Jahrgang> – Klassenarbeit.md` |
| test solution     | `<yyyy-mm-dd> <Subject> <Year> - Test - Solution.md` | `<JJJJ-MM-TT> <Fach> <Jahrgang> – Klassenarbeit – Erwartungshorizont.md` |
| grade scale       | `<yyyy-mm-dd> <Subject> <Year> - Test - Grade scale.md` | `<JJJJ-MM-TT> <Fach> <Jahrgang> – Klassenarbeit – Notenschlüssel.md` |

Other languages: the English words translated, same separators. Names already used in the unit win. The unit is always in the file name so wikilinks stay unique.

## Rules for every note

- Frontmatter: `type` (`analysis`, `unit-plan`, `lesson`, `worksheet`, `solution`, `test`), `subject`, `year`, `unit`, `created` (yyyy-mm-dd), `sources` (wikilink to the transcription), `curriculum` (wikilink) when a curriculum note is linked, `lang` when it differs from the vault's `language`.
- Base the note on the sources of the unit. Anything beyond them goes in a callout `> [!info] Addition (not from the sources)` (title in the note language). Invent no dates, quotes or formulas.
- No pupil names, grades or diagnoses in any note. A class is described as a group only (size, level, what it has covered). A scan that shows pupil work or a class list is not transcribed.
- A textbook page is cited (book, page), not reproduced, in anything meant to be handed out.
- A sheet for pupils and its solutions are two notes, never one: the class copy must not carry the solution.
- Never delete or overwrite a note: extend it and leave hand-edited parts as they are.
- Formulas as LaTeX, diagrams as Mermaid.

## Consultation, preferences and tasks

- Consult before writing a unit plan, a lesson or a worksheet: offer two or three concrete variants with the actual content (which example, which task from which book page, which order), one line each on what it trades off. Write the note only after the teacher chose.
- A preference the teacher shows a second time (for example: always an exercise lesson before a test) goes into the preferences section of the profile (append only). Say what was saved.
- A task of a worksheet or a test starts with an operator (calculate, name, explain, justify, compare). Requirement levels I to III: reproduce, apply, transfer.
- Maths and science: numbers are chosen so the result is traceable (round or clean intermediate steps), and units go through the calculation. Recompute every solution before it is written; a task whose result does not come out is replaced.

## Import (vault-inbox)

In a teacher vault `vault-inbox` proposes teacher targets, PARA targets and school targets side by side in one table, each by the roles the vault has.

- Textbook pages, own worksheets and own notes go to `<teaching>/<Subject>/<Year>/<Unit>/<sources>/` (subject and year from the profile, the unit from the content; an existing unit wins over a near-identically named new one), note type transcription, named as in the table of file names.
- A curriculum or a school-internal plan goes to the role `curricula`, note type curriculum: one Markdown note with the original as its source and the school year in the frontmatter (`source`, `school_year`).
- Name book and page in "What it is" when the scan shows them, and keep the page numbers in the transcription.
- A scan that shows pupil work (names, grades, answers of pupils) or a class list: the row's target is `stays in the inbox`, the reason says so, and nothing of it is copied into a note.

## Print (vault-pdf)

A unit (`<teaching>/<Subject>/<Year>/<Unit>/`) or a test (in the `assessments` role) prints as two sets, never mixed, by the names of the table of file names:

- **For pupils:** the worksheets and the test, the notes whose name has no solution suffix.
- **For the teacher:** the worksheet solutions and the test's marking scheme and grade scale, each its own PDF.
- Not printed unless named: sources, transcriptions, lesson plans, unit plan, subject analysis.
- A glob such as `* - Worksheet *.md` also matches the solutions, so list the notes by name, sort them into the two sets and print each note by itself.
- `.gitignore` entries to propose: `**/<file name>.pdf` for each kind of note that was printed, with `*` for unit, number, date, subject and year (`**/* - Worksheet * - Solution.pdf`).
- Report two lists, "for pupils" and "for the teacher", so a solution is not copied for the class by mistake.
