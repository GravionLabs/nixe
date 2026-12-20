# Nixe for school

A school vault turns what you get in class into study material: photos of the board and worksheets become summaries, timelines, exercises, flashcards and a plan for the next exam. This page is for pupils, and for parents who help set it up.

<Screenshot src="new-vault-school-dark.png" light="new-vault-school-light.png" alt="The dialog New vault with the type School ticked and the list of what will be created: Inbox, Subjects, Sources, Exams, Templates, Profile.md, the exam template and the rules" caption="A new school vault: the dialog lists what it creates." />

## What you need

- Nixe on a computer.
- An agent that runs the [skills](./skills/), for example [Claude Code](https://claude.com/claude-code), and [Node.js](https://nodejs.org), which installs them. The skills also need [PowerShell 7](https://learn.microsoft.com/powershell/).
- Optional: a private repository on GitHub, so the vault is backed up and reaches your [iPhone](./iphone) or [Android phone](./android).

The agent sends what it reads to its provider. A parent should look at its terms before a child uses it.

## Set up the vault

1. Run the command **New vault…** and choose an empty folder.
2. Tick **School**. Tick **PARA** too if the same vault holds your other notes.
3. Choose the language and press **Create vault**. Keep **Install the skills of the profiles** ticked.
4. Open `Profile.md` and fill it in. Every skill reads it first: the grade and the school type decide how long and how hard the material is.

```markdown
---
type: profile
name: Mia
grade: 8
school_type: Grammar school
state: Bavaria
school_year: 2026/27
---

# Profile

## Subjects

| Subject | Teacher | Textbook | Notes |
| ------- | ------- | -------- | ----- |
| Biology | Mr Klein | Natura 8 | |
| History | Ms Roth | Zeitreise 3 | essays in class |

## Notes for study material

- Preferred length of summaries: one page per topic
- What helps with learning (examples, sketches, mnemonics): sketches
- Difficult subjects or topics: dates in history
```

A skill that misses a fact asks you and adds the answer to the profile.

## How the vault is laid out

| Folder | Holds |
|---|---|
| `Inbox` | New photos and PDFs, before they are filed |
| `Subjects` | One folder per subject, one per topic inside it |
| `Exams` | The exam notes and the mock exams |
| `Templates` | The template `Exam.md` |

A topic keeps its originals and their transcription in `Sources`; the study material lies next to it:

```
Subjects/
  Biology/
    Photosynthesis/
      Sources/
        IMG_2041.jpg
        Photosynthesis - Transcription.md
      Photosynthesis - Summary.md
      Photosynthesis - Exercises.md
      Photosynthesis - Flashcards.md
Exams/
  2026-12-18 Biology - Exam.md
  2026-12-18 Biology - Mock exam.md
```

With PARA in the same vault, `Subjects` is `Areas/School`. In a German vault the subjects lie at the top of the vault.

## The week

1. **In class:** photograph the board and the worksheets. Put the photos and PDFs into `Inbox`.
2. **At home:** run `/vault-inbox`. The agent reads every photo and shows a table: what it found and which subject and topic it belongs to. Correct a row ("the second one is history") or say yes. Only then does it transcribe the pages word for word and file them under the topic.
3. **To learn:** run the skill you need for the topic.
4. **Before an exam:** run `/school-exam` two weeks ahead, and work through its study plan.

To run a skill, open **Skills** in the activity bar, choose it and press **Run…**, or type the call into an agent in the [terminal](./terminal).

<Screenshot src="skill-tab-dark.png" light="skill-tab-light.png" alt="The Skills view: the list of skills on the left, and the tab of a skill with the buttons Run, Copy call and Open SKILL.md and two examples, each with Copy and Run" caption="A skill with its examples. The school skills look the same (demo vault)." />

## The skills

| Call | What you get |
|---|---|
| `/vault-inbox` | The inbox filed under subject and topic, with a transcription of every page |
| `/school-summary <topic>` | `<Topic> - Summary.md`: key points, terms and typical exam questions |
| `/school-timeline <topic>` | `<Topic> - Timeline.md`: a timeline diagram and a table of the events |
| `/school-exercises <topic> [count\|focus]` | `<Topic> - Exercises.md`: exercises from easy to hard, the solutions folded away |
| `/school-flashcards <topic>` | `<Topic> - Flashcards.md`: cards of terms, dates, vocabulary or formulas |
| `/school-exam <subject> <date> <topics>` | An exam note with a study plan, and a mock exam with a folded marking scheme |
| `/vault-pdf <topic>` | The summary and the timeline of the topic as PDF files, to print |

### Calls to copy

```
/vault-inbox
/school-summary Photosynthesis
/school-timeline French Revolution
/school-exercises Quadratic equations 15
/school-flashcards French unit 4 vocabulary
/school-exam Biology 2026-12-18 cell biology, genetics
/vault-pdf Photosynthesis
```

A second `/school-exercises` on the same topic adds a new round; a second `/school-flashcards` adds only new cards. Nothing you wrote yourself is overwritten.

### What the notes look like

- **Summaries** rest on what was done in class. Anything the agent adds from elsewhere is marked *Addition (not from class)*, so you know what your teacher did not say.
- **Solutions** are in a folded box. Try the task first, then click the box open.
- **Formulas** are written as math and **diagrams** as drawings, which Nixe shows in the note.
- **The exam note** plans backwards from the date: first understand (summary), then memorize (flashcards), then apply (exercises), and the mock exam under time pressure two or three days before. The day before is for revision only. Tick off each step as a [task](./tasks).

### Print

`/vault-pdf` needs the [`nixe` command](./command-line). For one topic it prints only the summary and the timeline. Give it a folder or a note to print something else, and `--out` for where the PDFs go:

```
/vault-pdf Subjects/Biology --out ~/Documents/biology-pdf
```

## Good to know

- **Photos from the phone:** with the vault [on the iPhone](./iphone), or [on Android](./android#photos-into-the-inbox), take them with **Photo to inbox**. They reach the computer with the next sync.
- **Small files:** on the computer, a photo or a scan that you paste or drop into the inbox in Nixe is saved as a small picture, so the sync stays fast (**Settings → Vault → Vault → Shrink photos and scans in the inbox**).
- **Unreadable spots** are marked `[illegible]` or `[?]` in the transcription. The agent never guesses them. Fix them by hand, then run the skill again.
- **Flashcards** are written for the Obsidian plugin *Spaced Repetition*. Nixe shows them as a normal note; to learn with the plugin, open the vault in [Obsidian](./obsidian) too.
- **Privacy:** keep the GitHub repository private. Your notes, grades and photos are nobody else's business.
- **Nothing is lost:** the skills never delete or overwrite a note, and only `/vault-inbox` moves files out of the inbox, after you said yes. Under [Changes](./changes) you see and can undo what an agent did.

## When something goes wrong

| What you see | What to do |
|---|---|
| The skill says there is no transcription | Run `/vault-inbox` first: the study material is made from the transcriptions |
| The material is too easy or too hard | Check `grade` and `school_type` in `Profile.md` |
| The topic lands in a new folder next to the old one | Answer `/vault-inbox` with the right topic before you say yes |
| `/vault-pdf` says `nixe` is missing | Install the [command line tool](./command-line) |

More about each skill: [School skills](./skills/school).
