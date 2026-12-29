# Tasks

The view *Tasks* of the activity bar lists the open tasks of all notes of the vault (#1218); a task is checked off there and the list can be filtered. It is
below *Bases* in an open vault, on every platform with an activity bar (the phone layout has none);
the command *Show tasks* (`show-tasks`) opens it.

![The Tasks view with the tasks of two notes](../site/public/screenshots/tasks-light.png)

What counts as a task, and what is left out (for example the notes of the template folder), is the
same as for `nixe tasks`: see [cli.md](cli.md#tasks). The additional folders of a workspace are not
listed.

## In the search

The search finds notes by their tasks: `task:`, `task-todo:` (open) and `task-done:` (done), for
example `task-todo:(call bank)` or `task:""` for any task; see [cli.md](cli.md#query-syntax). It reads
the same table as the view, but also finds the tasks of the template folder. `task:call` looked for
the words *task call* before.

## The list

- Grouped by note (title and folder), in the order of path and line.
- A heading shows once above the tasks that follow it; tasks before the first heading have none.
- A click on a task, or Enter on it, opens the note in the preview tab at the line of the task; a
  double click pins the tab.
- The header shows the number of open tasks.
- At most 500 tasks are listed; with more, a line below says how many there are.

## Filters

Above the list are a text field and the choices *Folder* and *Tag* (#1220). They combine with each
other and with *Show done tasks*; the header counts the open tasks they let through.

- The text field keeps the tasks whose text contains what is typed, regardless of case; the list
  follows 150 ms after the last key.
- *Folder* offers the folders of the vault that hold a file and covers the folders below.
- *Tag* offers the tags of the index and covers nested tags (`#work` also finds `#work/next`). A tag
  matches when it stands on the line of the task or in the frontmatter of its note, as with
  [`nixe tasks --tag`](cli.md#tasks).
- *All* turns a choice off. Without a match the view says so and offers *Clear filters*, which
  empties the three and leaves *Show done tasks* as it is.

The filters stay while the app runs, also while another view is shown, and are cleared when another
vault opens.

## Checking off

Each task has a checkbox, named with the text of the task; Space toggles it (#1219). A click changes
only the `[ ]` of that line to `[x]`; line endings and the rest of the note stay as they are. It is a
normal edit, so it syncs with Git.

- A note that is open in an editor takes the edit in its buffer, with its unsaved changes; the edit
  is saved at once and can be undone there. (As with every edit, an editor saves a note with CRLF
  line endings with CRLF on every line.)
- A note that is not open is read, changed and written only while the disk holds what was read.
- The listed line counts while it still holds that task, checked or not: if it already has the
  wanted state, nothing is written, and a task of the same text elsewhere stays as it is.
- When the note changed so that the listed line holds something else, the task is found again if
  exactly one line is the listed one (or, when none is, exactly one differs from it only in the
  checkbox). Otherwise nothing is written and a notice says that the note changed.
- When the edit fails (a conflict, unsaved changes of a hidden tab, a missing file), the checkbox
  goes back and a notice shows the reason.
- The row is disabled while its edit runs; then the list follows the index. Several clicks on tasks
  of one note are written one after the other.

The switch *Show done tasks* also lists the done tasks, checked; unchecking one makes it open again.
It is off when the app starts and keeps its position until the app closes.

## States

While the index is built the view says so. Without an open task it says how to write one. When the
index failed or the tasks cannot be read it shows an error with *Retry*: it starts a failed index
again, otherwise it reads the tasks again, and it is disabled while that runs.

## How it is read

`TasksService` (`core/tasks/`) asks the command `tasks` ([Tauri commands](backend/tauri-commands.md))
while the view is shown: when it opens, when the switch or a filter changes, when the index is ready and after every batch of vault
changes the index applied (`IndexService.revision()`). The newest request wins. So a task that is
added, changed or checked off in a note shows once the note is saved.
