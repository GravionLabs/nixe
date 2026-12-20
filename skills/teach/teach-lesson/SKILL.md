---
name: teach-lesson
description: 'Prepare one lesson for a teacher: goal, prerequisites, course table with times, board entry, exercises and homework with book and page, two levels, what comes before and after. Use when a teacher says "prepare tomorrow''s lesson on the simple past for 7b" or "plan a lesson on fractions".'
argument-hint: '<subject> <topic> [class]'
---

# teach-lesson

`<subject> <topic> [class]`: `$ARGUMENTS`

Resolve the vault first and read the profile: `pwsh ../vault-inbox/scripts/Get-VaultRoles.ps1 -Vault <vault root>` prints `language`, the roles and `files.teacher-profile`. Roles, profile fields, file name patterns and the rules every note follows: `../teach-summary/references/teach-vault.md` (read it). Pupil data never goes into a note. Notes are written in the vault's `language`; this skill is in English.

## Steps

1. Find the unit `<teaching>/<Subject>/<Year>/<Unit>/` of the topic. Read the teacher profile (level, textbook, lesson length, preferences; with a class, its row), the transcriptions in the `sources` folder and the subject analysis. No transcription: suggest `/vault-inbox` first. No lesson length in the profile: ask and add it there.
2. Read the unit plan when there is one: this lesson's row, the lesson before and the one after. No plan: the note says so under before and after.
3. Consult before writing: offer two or three concrete variants with the actual content (which example, which task from which book page, which order, which social forms), one line each on what it trades off. Write the note only after the teacher chose.
4. Write the lesson note from the template `Lesson.md` of the `templates` role (name pattern of the vault's language) in the unit folder. Extend the template's table to the columns below.
5. With a class named: add one line to the log of that class in `classes` (date planned, link to the lesson). The log holds no names.
6. A preference the teacher shows a second time (for example: always a warm-up before the new content) goes into the preferences section of the profile (append only). Say what was saved.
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
- Every task has a source reference (book, page, or the transcription); no source: mark it `> [!info] Addition (not from the sources)`. A page is cited, not reproduced.
- An existing lesson note is extended or adjusted on request; never overwrite it and leave hand-edited parts.
- Describe the class as a group only, never single pupils; no slides, no seating plan.
