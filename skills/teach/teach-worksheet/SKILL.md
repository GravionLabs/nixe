---
name: teach-worksheet
description: 'Make a worksheet and a separate solution sheet for a class: tasks that start with an operator, by requirement level I to III, one worksheet per level, solutions with full working. Use when a teacher says "make a worksheet on Ohm''s law at two levels" or "create exercises for my class on fractions".'
argument-hint: '<topic> [levels|count|focus]'
---

# teach-worksheet

`<topic> [levels|count|focus]`: `$ARGUMENTS`

Resolve the vault first and read the profile: `pwsh ../vault-inbox/scripts/Get-VaultRoles.ps1 -Vault <vault root>` prints `language`, the roles and `files.teacher-profile`. Roles, profile fields, file name patterns and the rules every note follows: `../teach-summary/references/teach-vault.md` (read it). Pupil data never goes into a note. Notes are written in the vault's `language`; this skill is in English.

For a pupil's own self-study exercises with collapsed solutions use `school-exercises`, not this skill.

## Steps

1. Find the unit `<teaching>/<Subject>/<Year>/<Unit>/` of the topic. Read the teacher profile (level, textbook, preferences, level names), the transcriptions in the `sources` folder, the subject analysis and the unit plan when there are some. No transcription: suggest `/vault-inbox` first.
2. Fix the levels: the number given, else one. Names come from the profile (for example A and B course), else basic, standard, extended.
3. Consult before writing: offer two or three concrete variants with the actual content (which example, which task from which book page, which mix of requirement levels), one line each on what it trades off. Write the notes only after the teacher chose.
4. Write the worksheet from the template `Worksheet.md` of the `templates` role in the unit folder, one per level, and one solution sheet (name patterns of the vault's language). Number `n` is the next free one; a level goes into the name after the number.
5. Recompute every solution before it is written; a task whose result does not come out is replaced.
6. A preference the teacher shows a second time (for example: always a points column) goes into the preferences section of the profile (append only). Say what was saved.
7. Report what the sources lack for these tasks.

## Structure

Worksheet, headings in the note language; English form:

```markdown
# <Unit> - Worksheet <n>

Name: ____________ Class: ______ Date: ______

## Task 1 (I)

<Operator> ... Space or lines for the answer. Points: _ (only on request)
```

The solution sheet holds one section per task and level with the full working and the result, and links the worksheets. A worksheet never holds a solution, a hint that gives the result or a solution callout.

## Rules

- Every task starts with an operator (calculate, name, explain, justify, compare). Requirement levels I to III: reproduce, apply, transfer. Levels differ in demand on the same content, not in topic.
- A textbook task is referenced (book, page, number), never copied; a new task is the skill's own and marked `> [!info] Addition (not from the sources)` on the solution sheet.
- Maths and science: numbers are chosen so the result is traceable (round or clean intermediate steps); units go through the calculation.
- A further round writes a new pair of notes (`… 2`) with new tasks; existing sheets are not changed and no note is overwritten.
- Describe the class as a group only, never single pupils.
