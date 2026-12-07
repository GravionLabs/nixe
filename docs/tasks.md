# Tasks

The view *Tasks* of the activity bar lists the open tasks of all notes of the vault (#1218). It is
below *Bases* in an open vault, on every platform with an activity bar (the phone layout has none);
the command *Show tasks* (`show-tasks`) opens it.

![The Tasks view with the tasks of two notes](../site/public/screenshots/tasks-light.png)

What counts as a task, and what is left out (for example the notes of the template folder), is the
same as for `nixe tasks`: see [cli.md](cli.md#tasks). The additional folders of a workspace are not
listed.

## The list

- Grouped by note (title and folder), in the order of path and line.
- A heading shows once above the tasks that follow it; tasks before the first heading have none.
- A click on a task, or Enter on it, opens the note in the preview tab at the line of the task; a
  double click pins the tab.
- The header shows the number of open tasks.
- At most 500 tasks are listed; with more, a line below says how many there are.

## States

While the index is built the view says so. Without an open task it says how to write one. When the
index failed or the tasks cannot be read it shows an error with *Retry*: it starts a failed index
again, otherwise it reads the tasks again, and it is disabled while that runs.

## How it is read

`TasksService` (`core/tasks/`) asks the command `tasks` ([Tauri commands](backend/tauri-commands.md))
while the view is shown: when it opens, when the index is ready and after every batch of vault
changes the index applied (`IndexService.revision()`). The newest request wins. So a task that is
added, changed or checked off in a note shows once the note is saved.
