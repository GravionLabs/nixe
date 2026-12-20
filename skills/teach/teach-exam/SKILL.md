---
name: teach-exam
description: 'Set a class test for a teacher: tasks with operator, requirement level and points, a marking scheme with partial points, a grade scale, and variants (A/B course, version B, adapted version). Use when a teacher says "set a 45 minute class test on linear functions for 8a" or "make a test with a marking scheme and a version B".'
argument-hint: '<subject> <class or year> <units> [date|duration]'
---

# teach-exam

`<subject> <class or year> <units> [date|duration]`: `$ARGUMENTS`

Resolve the vault first and read the profile: `pwsh ../vault-inbox/scripts/Get-VaultRoles.ps1 -Vault <vault root>` prints `language`, the roles and `files.teacher-profile`. Roles, profile fields, file name patterns and the rules every note follows: `../teach-summary/references/teach-vault.md` (read it). Pupil data never goes into a note. Notes are written in the vault's `language`; this skill is in English.

For a pupil's own mock exam with study plan use `school-exam`, not this skill.

## Steps

1. Read the teacher profile (level names, school type, grade scale, preferences), the unit plans, the lessons and the worksheets of the units. Missing sources: suggest `/vault-inbox` first.
2. Ask once, in one message, only for what the notes do not give: duration, kind (short test, class test), the lessons and task types that were practised, weak points of the class as a group, variants wanted (see Variants). Offer the defaults from the profile.
3. Plan before writing: a table of the shares of the requirement levels (I reproduce, II apply, III transfer) with tasks and points per level. Middle school mostly I and II; upper school about 30/40/30. Show it so the teacher can check it, then write.
4. Write into the `assessments` role, from the template `Test.md` of the `templates` role, three notes (name patterns of the vault's language):
   - the test: header for name, class and date; every task with operator, level, points and answer space; no solution, no hint that gives a result.
   - the marking scheme: per task the expected content and points, partial points, the table of levels.
   - the grade scale: points to grade, from the profile's scale, else the school's usual one.
5. Check: the points of the tasks add up to the total; the table of levels matches the tasks; each task gets a time estimate and the sum fits the duration with time to read and check.
6. Recompute every solution in maths and science before it is written; a task whose result does not come out is replaced.
7. A preference the teacher shows a second time goes into the preferences section of the profile (append only). Say what was saved.
8. Report what the sources lack for these tasks and remind that the vault's remote must be private: a test not yet written must not leak.

## Variants

Only on request, each with its own marking scheme and the same total points ratio:

- a second level (A/B course): same structure, tasks shifted in demand.
- version B: changed numbers and material, same tasks and levels, for neighbours or for pupils who write later.
- an adapted version (fewer tasks, more structure, more time) for compensation of disadvantages; the pupil is never named.

Each variant is a separate test note with its own marking scheme; the grade scale follows the total points of that variant. A variant name goes after `Test` in the name.

## Rules

- Use other tasks than the worksheets of the units. A textbook task is referenced (book, page, number), never copied; a new task is marked `> [!info] Addition (not from the sources)` in the marking scheme.
- Every task starts with an operator (calculate, name, explain, justify, compare).
- Maths and science: traceable numbers, units through the calculation.
- Notes of a test not yet written carry `status: draft` and the date of the test; the teacher removes `draft` after it.
- No note is overwritten; a new round writes new notes.
- Grading pupil work and grade lists are out of scope. Describe the class as a group only.
