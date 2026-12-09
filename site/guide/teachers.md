# Nixe for teachers

A teacher vault holds your curricula, units, lessons, worksheets and tests as plain notes. Scan the pages you work from, and the [teaching skills](./skills/teach) turn them into a subject analysis, a unit plan, lessons, worksheets at several levels and a class test with a marking scheme.

<Screenshot src="new-vault-teacher-dark.png" light="new-vault-teacher-light.png" alt="The dialog New vault with the type Teacher ticked and the list of what will be created: Teaching, Sources, Assessments, Curricula, Classes, Templates, Teacher.md and the templates for lessons, worksheets and tests" caption="A new teacher vault: the dialog lists what it creates." />

## What you need

- Nixe on a computer, and an agent that runs the [skills](./skills/), for example [Claude Code](https://claude.com/claude-code), with [Node.js](https://nodejs.org) to install them. The skills also need [PowerShell 7](https://learn.microsoft.com/powershell/).
- A scanner or a phone camera.
- Optional: a **private** repository on GitHub for the [sync](./git-sync).

## Set up the vault

1. Run the command **New vault…** and choose an empty folder.
2. Tick **Teacher**. Tick **PARA** as well if the vault also holds your other notes.
3. Choose the language and press **Create vault**. Keep **Install the skills of the profiles** ticked.
4. Fill in `Teacher.md`. Every skill reads it first.

```markdown
---
type: teacher-profile
state: Hesse
school_type: Grammar school
subjects: [Maths, Physics]
school_year: 2026/27
---

# Teacher

## Classes

| Class | Subject | Year | Level | Textbook | Lessons per week |
| ----- | ------- | ---- | ----- | -------- | ---------------- |
| 6b    | Maths   | 6    | basic | Lambacher Schweizer 6 | 4 |
| 8a    | Physics | 8    | basic | Impulse Physik 7/8 | 2 |

## Preferences

- Test length (minutes): 45
- Task formats: short calculations, one text task
- What a sheet needs (header, answer lines, points column): header and points column
```

A skill that misses a fact asks and adds the answer here. A wish you repeat, such as "always a warm-up first", is saved under **Preferences** too, and the skill tells you so.

## How the vault is laid out

| Folder | Holds |
|---|---|
| `Inbox` | New scans, photos and PDFs. The Teacher profile does not create it: PARA does, or make the folder yourself |
| `Teaching` | The units, by subject and year: `Teaching/<Subject>/<Year>/<Unit>/` |
| `Assessments` | Tests with their marking schemes and grade scales |
| `Curricula` | The curriculum and the school's own plan |
| `Classes` | One folder per class, with a log that links to the units |
| `Templates` | `Lesson.md`, `Worksheet.md`, `Test.md` |

Material is filed by subject and year, not by class. Next year's class and a parallel class use the same unit; the class folder only notes what was held when.

```
Teaching/
  Maths/
    6/
      Fractions/
        Sources/
          Scan 2026-09-14.jpg
          Fractions - Transcription.md
        Fractions - Analysis.md
        Fractions - Unit plan.md
        Fractions - Lesson 1.md
        Fractions - Worksheet 1.md
        Fractions - Worksheet 1 - Solution.md
Assessments/
  2026-11-20 Maths 6 - Test.md
  2026-11-20 Maths 6 - Test - Solution.md
  2026-11-20 Maths 6 - Test - Grade scale.md
Classes/
  6b/
```

## From scan to test

1. **Collect:** put the curriculum, the textbook pages and your own sheets into `Inbox`, then run `/vault-inbox`. The agent shows a table of what it found and where it would file it. Correct it or say yes; only then does it transcribe the pages, with book and page, into the `Sources` of the unit. A curriculum goes to `Curricula`.
2. **Analyse:** `/teach-summary` writes the subject analysis: the content in teaching order, terms, prerequisites and typical pupil errors, linked to the curriculum.
3. **Plan the unit:** `/teach-unit` writes the unit plan: goals, a table of lessons with material and homework, and where the test sits.
4. **Prepare a lesson:** `/teach-lesson` writes one lesson: goal, a course table whose times add up to your lesson, the board entry, exercises and homework with book and page, and two levels.
5. **Make a worksheet:** `/teach-worksheet` writes a worksheet per level and a separate solution sheet.
6. **Set the test:** `/teach-exam` writes the test, its marking scheme and its grade scale.
7. **Print:** `/vault-pdf` with a unit or a test prints the sheets for the pupils and those for you as separate PDFs. It needs the [`nixe` command](./command-line).

Unit, lesson and worksheet are a conversation: the agent first offers two or three concrete variants (which example, which task from which page, which order) and writes the note only after you chose. Before a test it shows how the points are spread over the requirement levels, so you can check them first.

<Screenshot src="skill-run-dark.png" light="skill-run-light.png" alt="The dialog that runs a skill: the agent Claude Code and the field Arguments" caption="Run a skill from the Skills view: choose the agent and type the arguments." />

## Calls to copy

Run them from **Skills** in the activity bar with **Run…**, or type them into an agent in the [terminal](./terminal).

| Call | Arguments |
|---|---|
| `/teach-summary <unit or topic>` | The unit or topic |
| `/teach-unit <subject> <year> <unit> [weeks\|lessons]` | Without a length it takes the lessons per week from `Teacher.md` and asks for the weeks |
| `/teach-lesson <subject> <topic> [class]` | With a class it adds a line to that class's log |
| `/teach-worksheet <topic> [levels\|count\|focus]` | Without levels it makes one sheet |
| `/teach-exam <subject> <class or year> <units> [date\|duration]` | It asks once for what your notes do not say |

```
/vault-inbox
/teach-summary Fractions
/teach-unit Maths 6 Fractions
/teach-lesson English Simple past 7b
/teach-worksheet Ohm's law two levels
/teach-exam Maths 8a Linear functions 45 minutes
```

Variants of a test are made only when you ask: a second level, a version B with other numbers, or an adapted version. Each gets its own marking scheme.

## The rules the skills keep

- **No pupil data.** No note holds a pupil's name, grade or diagnosis; a class is described as a group. A scan that shows pupil work or a class list is not transcribed: it stays in the inbox with a message.
- **Textbooks are cited, not copied.** A task from the book appears as book, page and number in anything you hand out. Tasks the agent made up are marked as such.
- **Sheet and solution are two notes,** so the solution never ends up in the class copy.
- **Nothing is invented.** What goes beyond your sources is marked *Addition (not from the sources)*.
- **Nothing is overwritten.** An existing plan is extended, a second worksheet is a new pair, and your own edits stay.
- **Solutions are recomputed** in maths and science before they are written; a task that does not come out is replaced.

## Textbooks from publisher apps

Nixe works only with pages you scan or photograph, and with copy templates the publisher offers for teaching. It does not read the books inside the apps of the publishers: their terms forbid extracting that data.

Keep to what your licence allows for your own lesson preparation. Copy templates marked for copying are the best source. A page the agent reads is sent to its provider; whether your licence covers that is not settled, so check the terms of your publisher.

## With PARA in the same vault

Tick both profiles. `Teaching` then lies at `Areas/Teaching`, and the teaching rules apply only there, in `Assessments`, `Curricula` and `Classes`. `/vault-inbox` proposes targets of both kinds in one table, so the minutes of a staff meeting go to a project and a textbook scan to its unit.

## Good to know

- **Keep the repository private.** A test that is not written yet must not leak; `/teach-exam` reminds you. Its notes say `status: draft` until then.
- **For pupils' own practice** with folded solutions and a study plan, the [school skills](./school) are the right ones, not these.
- Everything an agent wrote is under [Changes](./changes), where you can take it back.

## When something goes wrong

| What you see | What to do |
|---|---|
| The skill says there is no transcription | Run `/vault-inbox` first |
| The plan says "no curriculum note" | Scan the curriculum into the inbox; it is filed under `Curricula` |
| A scan stays in the inbox | It shows pupil work or a class list; remove it from the vault |
| Times or levels do not fit your school | Add them to the **Preferences** in `Teacher.md` |

More about each skill: [Teaching skills](./skills/teach).
