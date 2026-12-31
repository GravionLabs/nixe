---
name: teach-lesson
description: 'Prepare one lesson for a teacher from the sources and the unit plan. Use when a teacher says "prepare tomorrow''s lesson on the simple past for 7b" or "plan a lesson on fractions".'
argument-hint: '<subject> <topic> [class]'
---

# teach-lesson

`<subject> <topic> [class]`: `$ARGUMENTS`

Run `pwsh ../vault-inbox/scripts/Get-VaultRoles.ps1 -Vault <vault root>` and use only its paths. Roles, profile fields, file name patterns and the rules every note follows: `../teach-summary/references/teach-vault.md` (read it).

## Steps

1. Find the unit `<teaching>/<Subject>/<Year>/<Unit>/` of the topic. Read the teacher profile (level, textbook, lesson length, preferences; with a class, its row), the transcriptions in the `sources` folder and the subject analysis. No transcription: suggest `/vault-inbox` first. No lesson length in the profile: ask and add it there.
2. Read the unit plan when there is one: this lesson's row, the lesson before and the one after. No plan: the note says so under before and after.
3. Consult before writing (`teach-vault.md`); the variants also show the social forms.
4. Write the lesson note from the template `Lesson.md` of the `templates` role (name pattern of the vault's language) in the unit folder. Extend the template's table to the columns below.
5. With a class named: add one line to the log of that class in `classes` (date planned, link to the lesson). The log holds no names.
6. Save a preference the teacher shows a second time (`teach-vault.md`).
7. Report what the sources lack for this lesson.

## Structure

Headings in the note language; English form:

```markdown
# <Unit> - Lesson <n>

## Goal

What pupils can do at the end, in one or two sentences.

## Prerequisites

What must be known, and where it was taught.

## Course

| Time | Phase | Teacher | Pupils | Social form | Material |

## Board

The board or notebook entry as it should stand.

## Exercises

In class and homework, each with book and page.

## Levels

What changes for the weaker and for the stronger group.

## Before and after

What the lesson before ends with, what the next one starts from.
```

## By subject

- Maths and science: a worked example and the typical errors with it (from the analysis); a calculation shown in steps.
- Languages: target language for the content (examples, tasks, board), the vault language for the plan around it.
- History and politics: one source or a leading question the lesson answers.

## Rules

- The times in the course table add up to the lesson length of the profile; every phase has a time.
- Every task has a source reference (book, page, or the transcription); without a source it is an addition.
- An existing lesson note is extended or adjusted on request.
- No slides, no seating plan.
