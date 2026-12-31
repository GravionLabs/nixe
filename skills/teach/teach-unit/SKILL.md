---
name: teach-unit
description: 'Plan a unit of lessons for a teacher: goals, a table of lessons with sources, the assessment. Use when a teacher says "plan a unit on fractions for year 6" or "plan the unit series".'
argument-hint: '<subject> <year> <unit> [weeks|lessons]'
---

# teach-unit

`<subject> <year> <unit> [weeks|lessons]`: `$ARGUMENTS`

Run `pwsh ../vault-inbox/scripts/Get-VaultRoles.ps1 -Vault <vault root>` and use only its paths. Roles, profile fields, file name patterns and the rules every note follows: `../teach-summary/references/teach-vault.md` (read it).

## Steps

1. Find the unit `<teaching>/<Subject>/<Year>/<Unit>/`. Read the teacher profile (class, level, textbook, lessons per week, preferences), the transcriptions in its `sources` folder and the subject analysis when there is one. No transcription: suggest `/vault-inbox` first.
2. Look for a curriculum note in `curricula` for subject and year. The school-internal plan wins over the framework. None found: ask for it once, then go on without; the plan says "no curriculum note" and names no curriculum reference.
3. Fix the length: the given weeks or lessons, else lessons per week of the profile times the weeks the teacher names; ask when neither is known.
4. Consult before writing (`teach-vault.md`); the variants also show where the test sits.
5. Write the unit plan (name pattern of the vault's language) in the unit folder.
6. Save a preference the teacher shows a second time (`teach-vault.md`).
7. Report the lessons without a source and what the sources lack.

## Structure

Headings in the note language; English form:

```markdown
# <Unit>

> [!abstract] In short
> What is taught over how many lessons and how it ends.

## Goals and competences

Goals of the unit; link to the curriculum note and the competences it meets.

## Prerequisites

What pupils must know already, and where it was taught.

## Lessons

| No | Topic | Goal | Material (book, page) | Homework |

## Assessment

Planned test or other proof, its place in the series, the topics it covers.

## Levels

Where the levels of the class differ and what changes there (group only).
```

## Rules

- Every lesson has a goal and a source reference (book, page, or the transcription); without a source it is an addition.
- No dates or holidays: the plan counts lessons, not days.
- Lesson plans themselves are `teach-lesson`, not part of this note.
- An existing plan is extended or adjusted on request (a lesson dropped, the test moved). Lessons already held, as logged in `classes`, stay as they are.
