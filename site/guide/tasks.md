# Tasks

Write tasks where they come up, in any note. The Tasks view collects them from the whole vault.

<Screenshot src="tasks-dark.png" light="tasks-light.png" alt="The Tasks view in the sidebar with the open tasks of two notes, grouped by note and heading, and the note Ideas open at a task" caption="The open tasks of all notes (demo vault)." />

## Write a task

A task is a list item with a box:

```markdown
- [ ] Call the bakery
- [ ] Book the train #travel
- [x] Water the plants
```

`[ ]` is open and `[x]` is done. Indented and numbered lists work too.

## Find and check off tasks

1. Open **Tasks** in the activity bar, or run **Show tasks**.
2. Click a task to open its note at that line.
3. Tick the box to check it off. Only the `[ ]` of that line changes in the note.

**Show done tasks** lists the finished ones too; untick one to open it again.

## Filter

| Filter | Shows |
|---|---|
| Text field | Tasks that contain the text |
| **Folder** | Tasks of the notes in that folder and below |
| **Tag** | Tasks with the tag on their line or in the properties of their note. `#work` also finds `#work/next` |

The filters combine. **Clear filters** shows when nothing matches.

## An example: tasks of a project

Give the project note a tag in its properties, and all its tasks are found by it:

```markdown
---
tags: [project/kitchen]
---

# New kitchen

## This week

- [ ] Measure the wall
- [ ] Ask for two offers #waiting
```

Choose the tag `project/kitchen` to see the whole project, or `waiting` to see what you wait for anywhere.

## In the terminal

```bash
nixe tasks                          # all open tasks
nixe tasks --tag project/kitchen    # of one project
nixe tasks train --path Projects/   # with a word, in a folder
```

## Good to know

- Tasks in your template folder and in code blocks are left out.
- The view lists up to 500 tasks; filter when you have more.
- There are no due dates or repeating tasks.
