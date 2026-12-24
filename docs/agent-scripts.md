# Agent scripts

An agent script is a saved agent call: a Markdown file whose frontmatter names the harness, model,
tools, inputs and output target, and whose body is the prompt. You run it on the open note. The
format is the one of [GravionLabs/agent-scripts](https://github.com/GravionLabs/agent-scripts);
the decisions for Nixe are in [ADR 0011](adr/0011-agent-scripts-in-nixe.md).

Agent scripts exist on the desktop only. The iOS build has no script commands and buttons and never
calls the runner; the files stay in the vault.

Nixe starts the installed agent CLI with your login. It has no API client and stores no key.

The CLI (and the `git` of the runner) is looked up in the `PATH` of your login shell, as in the
[terminal](frontend/terminal.md), and gets it as its `PATH`: an app started from Finder, the Dock or a
desktop launcher has only a short `PATH` of its own. When the shell cannot tell it, and on Windows,
it is the `PATH` of Nixe.

## Where scripts live

Scripts are the files `.agents/scripts/*.md` of the vault root (in a workspace with several folders
the first one), one level. They are committed with the vault. The list is read when the vault opens
and when a file under `.agents/scripts/` changes.

```markdown
---
name: summarize
description: Summarize the open note
tools: [Read]
output: { target: show }
---
Summarize the note {file} in three bullet points.
```

## Create and edit scripts

![The Scripts view and the properties of a script](../site/public/screenshots/scripts-light.png)

**New agent script** (command palette, or `+` in the Scripts view) asks for a template and a name:
lowercase letters, digits and `-`, not starting with `-`, at most 64. Nixe writes
`.agents/scripts/<name>.md` from the template and opens it in the editor. A name that a script or a
file already has is refused; nothing is overwritten.

| Template | What it writes |
|---|---|
| *Empty* (default) | Harness `claude`, output `show`, tools `Read`, a prompt on `{file}`. |
| *Mind map of a topic* | A finished script; choosing it fills in the name `mind-map`. See below. |

### Mind map of a topic

The script asks for the input `topic`, searches and reads the notes of the vault, groups them in its
own words and writes one new note `Mind map - <topic>.md` in the vault root: a Mermaid `mindmap`
block and, below it, wikilinks to the notes it used. An existing file gets a number in the new name.
The result panel names the note. The prompt tells the agent never to change an existing note; this
is an instruction, not a limit of its tools (see [Limits](#limits)).

Its tools are `Read`, `Grep`, `Glob` and `Write`, so it runs after the trust dialog without a further
grant. To let it search with the index of Nixe, add `Bash(nixe search:*)` to `tools`, say in the
prompt to use `nixe search`, trust the script again and switch the grant of that entry on.

The **Scripts** view of the activity bar (command *Show scripts*) lists the scripts, one row each:
name, description, output target, triggers, trust state and why it cannot run. An invalid script
shows its validation message. A `watch` trigger names its folder; a `schedule` trigger shows
"schedule: runs in poimen", because Nixe runs no schedule. *Run* starts the script like its palette
command, on the open note; it is disabled when no grant would let the script run. *Edit* opens the
file. The scripts are not part of the file tree.

### Why a script cannot run

The list, the palette, the result panel and the offered files show why a script or a trigger does not
run in the language of the app. The core sends each reason as `{ code, params, detail, cause }`: the
codes and their parameters are in `src-tauri/src/scripts/reason.rs`, the texts in
`src/app/core/scripts/script-reason.ts` (a spec fails when a code has no text). `detail` is the
English text: the log gets it, and it shows for a code the app does not know. `cause` is the reason
of a failed run (`run-failed`). Texts of the runner library stay English: the problems of an invalid
file (`invalid`, parameter `errors`) and everything with the code `other`, which also holds errors of
Git and of the file system. The errors of the commands themselves (*Trust*, *Run selected*) are
[command errors](../src-tauri/src/command_error.rs), not these reasons.

While the list is first read, the view shows placeholders. Without a script it offers **New agent
script**; when the list cannot be read, it says so and offers *Retry*.

For a note in `.agents/scripts/` the **Properties** panel has a field for each key the runner knows;
all other keys keep their generic field. The block in the note itself stays generic.

| Key | Field |
|---|---|
| `harness` | A choice of `claude` and `copilot`, and the value the file has. |
| `model` | Text; an empty field removes the key. |
| `output` | The target, and `path` for `file` and `append`. |
| `tools` | A list of tool entries. |
| `inputs` | A list of input names. A new one is required; its description and default are edited in the source. |
| `triggers` | A list. A new entry watches a folder (`watch`); a `schedule` is written in the source. |

A mapping with comments inside (`output`, `inputs`) is not rewritten by a field; edit it in the
source.

Saving a script reads the list again. A validation message shows at the field it names, else above
the panel; it is the state of the saved file. Saving changes the hash, so the script is *Changed since
trusted* and asks for trust again.

## Running on a note

- Each script is a command `Script: <name>` of the command palette. A script that cannot run shows
  why instead of its description, and choosing it shows that reason in the result panel.
- `Pin script to toolbar: <name>` adds a toolbar button, `Unpin script from toolbar: <name>`
  removes it. The pins are an app setting per vault.
- Before the start Nixe saves the unsaved edits of the open note, because the agent reads the disk.
  A note that cannot be saved (an external change waits for your choice) stops the start.
- `{file}` is the open note, relative to the vault root. `{selection}` is the text selected in the
  editor (live preview or source mode); a script that uses it does not start without a selection.
- Declared `inputs` are asked for in a dialog, with their defaults filled in.
- While a script runs, the status bar shows its name; a click on it stops the run. You can keep
  editing. A second start of a running script is refused.

## Trust and grants

After the trust dialog the core asks natively once more, with the file and the grants: a script in the
webview cannot trust a script of the vault by itself ([access.md](backend/access.md)).

A script runs only while its content is what you trusted. A new script, and one whose file changed
(also by your own edit or a pull), opens the trust dialog. It shows the frontmatter, the prompt and
the tools of exactly the read whose SHA-256 is stored. The trust is kept in the app data directory,
never in the vault.

`Read`, `Grep`, `Glob`, `Edit` and `Write` are allowed by trusting the script. Every other tool, in
particular shell, web and MCP tools, needs a grant: one switch per entry, off by default. A script
that misses a grant does not run; the result panel then offers *Review grants*. For a script with a
`watch` trigger the dialog also states the [folder trigger](#folder-triggers).

![The trust dialog](../site/public/screenshots/script-trust-light.png)

## Output targets

A target applies only when the run ends `ok`.

| `output.target` | What happens |
|---|---|
| `show` | The answer shows in the result panel. |
| `file` | The runner writes a new note at `path`. An existing file is an error and the text stays in the panel. |
| `append` | The runner appends to the note at `path`; `{file}` is the open note. |
| `replace` | The answer replaces the selection in the editor, as one change you can undo. When the selected text changed during the run, or the editor of the note is not open any more (another tab shows), it shows in the panel instead. |

A note that the runner wrote reloads like after every change on disk.

The result panel is the tab *Result* of the right panel. It renders the answer as Markdown and has a
copy button. After `error`, `failed`, `timeout`, `cancelled` or `refused` it shows the status and
the reason, and no target is applied.

![The result panel](../site/public/screenshots/script-result-light.png)

## Limits

- A run you start writes directly into the vault: the agent's own edits and the output target. Take
  changes back in the Git changes. A vault without Git has no undo for them.
- `Edit` and `Write` are **not limited to the vault**. A trusted script, or text in a note it reads,
  can read and change other files of yours.
- After a failure or a stop no target is written, but files the agent had already edited stay
  changed.
- Without the agent CLI the run fails and names the program to install and sign in to. `copilot`
  scripts are refused.

## Folder triggers

A script with `triggers: [{ watch: "<folder or glob>" }]`, relative to the vault root, runs once for
each new file that arrives there while Nixe is open, without a click
([ADR 0011](adr/0011-agent-scripts-in-nixe.md) "Folder trigger" has all rules;
[tauri-commands.md](backend/tauri-commands.md) "Agent scripts" the core).

```markdown
---
name: triage-inbox
tools: [Read, Edit]
output: { target: append, path: Triage.md }
triggers:
  - watch: Inbox
---
Read {file} and add one line that says where it belongs.
```

### Trust

The trust dialog of such a script states that it then runs without a user action when files arrive in
the watched folders, that triggered runs get only `Read`, `Grep`, `Glob`, `Edit` and `Write` (grants
do not apply) and that they write to a review branch. Only trust given with this statement turns the
trigger on. A script that was trusted without it asks again at its next *Run*. The files that are in
the folder when you trust the script count as handled.

### What a run does

A triggered run never writes into your notes: it works on a new review branch, which you accept or
reject in the Git view. It runs only in a vault that is a Git repository and with a review branch
prefix set.

### Offered files

Some files do not start a run by themselves: they arrived while Nixe was closed, changed while the
script ran, are over the daily limit, were the input of a failed run, or were found when you switched
folder triggers on again. A notice names how many wait; *Show files* (or the command *Show files
offered by folder triggers*) opens the list with script, file and reason. *Run selected* runs the
chosen files. *Dismiss* takes them off the list; a file that is still new is offered again after a
restart or after you open another vault and come back.

![The files offered by folder triggers](../site/public/screenshots/script-offered-light.png)

### Status

- The status bar shows a triggered run with the name of its script; a click stops it. After a failed
  run it shows *Triggered run failed* until you click it, which opens the Scripts view.
- The Scripts view shows for each script with a `watch` entry whether its trigger is *Active*, *Off*
  (the setting) or *Not eligible* with the reason, and how the last triggered run since Nixe started
  ended. *Review changes* opens the review of the branch of a finished run.

### Settings

**Settings → Agent scripts**:

| Setting | Key | Meaning |
|---|---|---|
| Folder triggers | `scriptTriggersEnabled` | On by default. Off: no folder trigger runs. |
| Triggered runs per script per day | `scriptTriggerRunsPerDay` | 1 to 96 in 24 hours, 24 by default. |
