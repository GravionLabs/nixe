# Teacher vault: what the teach skills read

Shared by the skills of the group `teach` (`teach-summary` and the skills that follow it). Vault configuration in general: `../vault-inbox/references/vault-config.md` (skill `vault-inbox`).

## Resolve first

`pwsh ../vault-inbox/scripts/Get-VaultRoles.ps1 -Vault <vault root>` prints `language`, the roles (`path`, `exists`), `files.teacher-profile` and the template folder as JSON. Use these paths, never a fixed folder name.

| Role          | English default | German             | Holds                                              |
| ------------- | --------------- | ------------------ | -------------------------------------------------- |
| `teaching`    | `Teaching`      | `Unterricht`       | the units, by subject and year                     |
| `sources`     | `Sources`       | `Quellen`          | inside a unit: scans and their transcriptions      |
| `assessments` | `Assessments`   | `Leistungsnachweise` | class tests with marking scheme and grade scale  |
| `curricula`   | `Curricula`     | `Lehrpläne`        | the curriculum framework and the school-internal plan |
| `classes`     | `Classes`       | `Lerngruppen`      | one folder per class with a log                    |
| `templates`   | `Templates`     | `Vorlagen`         | `Lesson.md`, `Worksheet.md`, `Test.md`             |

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
- Formulas as LaTeX, diagrams as Mermaid. A callout is a plain blockquote in other readers.
