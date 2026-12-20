---
name: teach-summary
description: 'Write the subject analysis of a topic for a teacher from the transcriptions of its sources: content, terms, prerequisites, typical pupil errors. Use when a teacher says "analyse the topic" or "prepare the subject analysis" for a class.'
argument-hint: '<unit|topic>'
---

# teach-summary

Unit or topic: `$ARGUMENTS`

Resolve the vault first and read the profile: `pwsh ../vault-inbox/scripts/Get-VaultRoles.ps1 -Vault <vault root>` prints `language`, the roles and `files.teacher-profile`. Roles, profile fields, file name patterns and the rules every note follows: `references/teach-vault.md` (read it). Pupil data never goes into a note.

## Steps

1. Find the unit `<teaching>/<Subject>/<Year>/<Unit>/`, read the teacher profile (classes, level, textbook) and all transcriptions in its `sources` folder. No transcription: suggest `/vault-inbox` first.
2. Look for a curriculum note in `curricula` that fits subject and year; link it in `curriculum` when one exists. The school-internal plan wins over the framework.
3. Write the analysis (name pattern of the vault's language). It exists: extend it, do not replace it.
4. Report what went in and where the sources were gappy, illegible or contradictory.

## Structure

Headings and callout titles in the note language; English form:

```markdown
# <Unit>

> [!abstract] In short
> What the topic is and why it matters at this level, 3-5 sentences.

## Content in order

The content as the sources teach it, one section per step, in teaching order.

## Terms

| Term | Explanation |

## Prerequisites

What pupils must know already, and where it was taught.

## Typical errors and misconceptions

Error, likely cause, how to recognise it in class.

## Curriculum

Link to the curriculum note and the competences this unit meets.

## Open points

What the sources lack, what was illegible or contradictory.
```

## Rules

- Write for the teacher: precise, subject-level, no study tips for pupils.
- Describe the class as a group only (level, what it has covered), never single pupils.
- Cite a textbook page (book, page); do not reproduce it.
- Additions beyond the sources are marked `> [!info] Addition (not from the sources)`.
- By subject:
  - **Maths/science:** definition, conditions, worked example, typical mistakes in the calculation.
  - **Languages/literature:** content, motifs, stylistic devices with quotes from the sources.
  - **History/geography/social studies:** causes, course, consequences; sources and their perspective.
