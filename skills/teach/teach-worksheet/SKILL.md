---
name: teach-worksheet
description: 'Make a worksheet and a separate solution sheet for a class, also one worksheet per level. Use when a teacher says "make a worksheet on Ohm''s law at two levels" or "create exercises for my class".'
argument-hint: '<topic> [levels|count|focus]'
---

# teach-worksheet

`<topic> [levels|count|focus]`: `$ARGUMENTS`

Run `pwsh ../vault-inbox/scripts/Get-VaultRoles.ps1 -Vault <vault root>` and use only its paths. Roles, profile fields, file name patterns and the rules every note follows: `../teach-summary/references/teach-vault.md` (read it).

For a pupil's own self-study exercises with collapsed solutions use `school-exercises`, not this skill.

## Steps

1. Find the unit `<teaching>/<Subject>/<Year>/<Unit>/` of the topic. Read the teacher profile (level, textbook, preferences, level names), the transcriptions in the `sources` folder, the subject analysis and the unit plan when there are some. No transcription: suggest `/vault-inbox` first.
2. Fix the levels: the number given, else one. Names come from the profile (for example A and B course), else basic, standard, extended.
3. Consult before writing (`teach-vault.md`); the variants also show the mix of requirement levels.
4. Write the worksheet from the template `Worksheet.md` of the `templates` role in the unit folder, one per level, and one solution sheet (name patterns of the vault's language). Number `n` is the next free one; a level goes into the name after the number.
5. Recompute every solution (`teach-vault.md`).
6. Save a preference the teacher shows a second time (`teach-vault.md`).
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

- Levels differ in demand on the same content, not in topic.
- A textbook task is referenced by book, page and number; a new task is marked as an addition on the solution sheet.
- A further round writes a new pair of notes (`… 2`) with new tasks; existing sheets are not changed.
