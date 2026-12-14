# Agent scripts

An agent script is a prompt you saved: *summarize this note*, *improve this paragraph*, *sort what arrives in the inbox*. One click runs it on the open note, and the answer appears beside it.

<Screenshot src="script-result-dark.png" light="script-result-light.png" alt="The note Nixe with the result of the script summarize in the panel on the right" caption="The answer of a script beside its note (demo vault)." />

You need [Claude Code](https://claude.com/claude-code), installed and signed in. Nixe uses your login and stores no key.

## Your first script

1. Open **Scripts** in the activity bar and press **+**.
2. Keep the template *Empty* and name the script `summarize`.
3. Replace its text:

   ```markdown
   ---
   name: summarize
   description: Summarize the open note
   tools: [Read]
   output: { target: show }
   ---
   Read {file} and summarize it in three bullet points. Then list its open tasks.
   ```

4. Open a note and run the command **Script: summarize**.
5. Nixe shows the script and asks whether you trust it. Choose **Trust and run**.

The status bar shows the script while it runs; a click there stops it. Run **Pin script to toolbar: summarize** to give it a button.

<Screenshot src="scripts-dark.png" light="scripts-light.png" alt="The Scripts view with three scripts, the script triage-inbox open in the editor and its properties as fields on the right" caption="The Scripts view. The properties of a script are fields on the right." />

## What you can set

| Key | Meaning | Default |
|---|---|---|
| `description` | What the list shows | none |
| `tools` | What the agent may use | nothing |
| `output` | Where the answer goes | `show` |
| `inputs` | What to ask you before it starts | none |
| `model` | The model, for example `sonnet` | that of Claude Code |
| `timeout` | When to give up, for example `5m` | `10m` |
| `triggers` | A folder to watch | none |

In the prompt, `{file}` is the open note, `{selection}` the selected text and `{name}` an input of that name.

### Where the answer goes

| `target` | The answer |
|---|---|
| `show` | Shows in the panel on the right |
| `replace` | Replaces the selected text. You can undo it |
| `append` | Is added to the note in `path` |
| `file` | Becomes the new note in `path`. An existing one is never overwritten |

## Trust

<Screenshot src="script-trust-dark.png" light="script-trust-light.png" alt="The dialog that asks whether to trust the script summarize: it shows its settings, its prompt and a switch for a tool that needs a grant" caption="You see what a script does before it runs." />

A script runs only if you trusted exactly this text. When the file changes, also through a sync, Nixe asks again.

Trusting a script lets it use `Read`, `Grep`, `Glob`, `Edit` and `Write`. Anything else, such as the shell or the web, needs a switch of its own in the dialog, which is off at first.

:::caution[WARNING]
A script with `Edit` or `Write` can change files, also outside the vault. Trust only what you have read, and keep the vault under [Git](./git-sync) so that you can take changes back.
:::

## Run it when a file arrives

With a trigger, a script runs for every new file in a folder while Nixe is open:

```yaml
triggers:
  - watch: Inbox
```

Such a run never changes your notes directly: its work waits as a [suggestion](./changes#review-what-an-agent-changed). The vault has to be under Git.

Files that arrived while Nixe was closed are offered to you instead:

<Screenshot src="script-offered-dark.png" light="script-offered-light.png" alt="The dialog Files for folder triggers: two files of the inbox to choose from" caption="Choose which of the waiting files to run." />

Turn all triggers off, or limit how often they run, under **Settings → Sync & Tools → Agent scripts**.

## Scripts to copy

Save each as a file in `.agents/scripts/` of your vault, named like its `name`.

### Improve the selected text

```markdown
---
name: improve
description: Improve the selected text
output: { target: replace }
---
Improve the spelling, grammar and style of this text. Keep its language, its meaning and its
Markdown. Answer with the improved text only:

{selection}
```

### Translate the selection

This one asks for the language before it starts:

```markdown
---
name: translate
description: Translate the selected text
inputs:
  language:
    description: The language to translate to
    default: English
output: { target: replace }
---
Translate this text to {language}. Keep the Markdown. Answer with the translation only:

{selection}
```

### Find related notes

```markdown
---
name: connect
description: Find notes this one should link to
tools: [Read, Grep, Glob]
output: { target: show }
---
Read {file}. Search the other notes for up to five that belong to the same topic and are not linked
yet. List each as a [[wiki link]] with one sentence on why it fits.
```

### Questions for studying

```markdown
---
name: quiz
description: Add five questions to the open note
tools: [Read]
output: { target: append, path: "{file}" }
---
Read {file} and write five questions that test whether someone understood it. Start with the heading
"## Questions". Put the answers below, under "## Answers".
```

### Sort the inbox

```markdown
---
name: triage-inbox
description: Say where new files belong
tools: [Read, Glob]
output: { target: append, path: Triage.md }
triggers:
  - watch: Inbox
---
Read {file}. Look at the folders of the vault and answer with one line: a [[wiki link]] to the file,
the folder it belongs in and the reason.
```

## When something goes wrong

| What you see | What to do |
|---|---|
| The script is *invalid* | The Scripts view and the properties name the wrong key |
| It asks for a selection | It uses `{selection}`: select some text first |
| It needs a grant | Choose **Review grants** and switch on the tool |
| The agent was not found | Install Claude Code and sign in |

Not sure whether you want a script or a skill? [Compare them](./skills/#skill-or-agent-script).
