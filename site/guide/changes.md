# Changes and history

See what changed in your notes, go back to an earlier version and decide what an agent's work adds to your vault.

## What you changed

Open **Git** in the activity bar. **Changes** lists what was not saved yet: an orange dot is a changed note, a green plus a new one. Click a note to compare it with its saved version.

<Screenshot src="git-compare-dark.png" light="git-compare-light.png" alt="The note Ideas compared: the saved version on the left and the version of now on the right" caption="The saved version beside the one of now." />

- **Rendered** shows both versions as you read them, **Source** the changed lines.
- **↺** on a row discards the changes of that note.
- **Changes since** looks further back: the last sync, yesterday, last week or a version you choose. Handy after a holiday, or to see what somebody else wrote.

## The history of a note

1. Open the note.
2. Open **Note history** in the activity bar.

<Screenshot src="history-dark.png" light="history-light.png" alt="The history of the note Nixe in the sidebar: two versions with their dates, and the deleted note Scratch under Trash" caption="The versions of a note, and the deleted notes under Trash." />

- Click a version to see what it changed.
- **Restore this version** brings it back.
- **Copy content** copies it, to take over just a paragraph.
- **Trash** lists deleted notes.

Every save is one version, so a vault that [syncs automatically](./git-sync#sync) has a version for every few minutes of work.

## Review what an agent changed

An agent can tidy your notes without touching them: it works on a branch of its own, and Nixe shows that branch as a **suggestion**.

<Screenshot src="git-review-dark.png" light="git-review-light.png" alt="A suggestion from Claude for two notes: a changed line of the note Home with the buttons Accept section and Reject section" caption="A suggestion: accept or reject each change." />

1. The status bar says *1 suggestion to review*. Click it.
2. Click the suggestion in the Git view.
3. Go through the notes and accept or reject each section, or a whole note.
4. **Finish review**. What you accepted is saved to your vault; the branch is deleted.

You can stop halfway; your decisions are still there later.

### Tell the agent to work this way

Nixe shows branches whose name starts with `claude/`. Add this to the `AGENTS.md` (or `CLAUDE.md`) of your vault:

```markdown
## Working in this vault

- Never commit to the branch the user works on. Create a branch named `claude/<topic>`
  and commit there.
- One topic per branch, small commits with a message that says what changed and why.
- Push the branch when you are done. Do not merge it; the user reviews it in Nixe.
- Do not delete or rename notes unless the task says so.
```

Then ask for something, for example in the [terminal](./terminal):

> Find the notes without tags and add fitting ones. Use a branch.

:::tip[TIP]
The agent switches the branch of the folder it works in. When it is done, make sure that the vault is back on your own branch: the status bar shows its name.
:::
