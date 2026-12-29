# Reviewing changes of an agent

Nixe is the inbox for changes that an agent (for example Claude Code) makes in your vault. The agent
never writes to the branch you work on. It works on its own branch, and Nixe lists that branch until
you have merged it.

## Convention

- **Branch prefix.** The agent names every branch with the prefix `claude/`, for example
  `claude/tidy-inbox`. Nixe lists the local and the remote branches with this prefix that are ahead of
  the branch you have checked out. Change the prefix in Settings > Sync & Tools > Sync (*Review branch prefix*); an
  empty prefix turns the review off.
- **One topic per branch.** One branch holds one piece of work (clean up the inbox, add tags to the
  reading notes). You review and merge it as a whole, so a small branch is easy to judge.
- **Small commits with a clear message.** Nixe shows the commit messages of the branch next to its
  author and date.
- **Push the branch.** Nixe lists a remote branch once its remote-tracking ref exists locally. Sync
  fetches only the working branch, so on another device run `git fetch` first; the status bar then
  shows `n branches to review`.

## Producing review branches

An agent that commits with Git itself follows the convention above. An agent that writes through the
[MCP server](mcp.md) gets the branches for free: `nixe mcp --allow-write --review-branch <name>`
commits every write of its tools to `claude/<name>` without a checkout and never to your branch
([Review before it lands](mcp.md#review-before-it-lands)). The branch is not pushed; Nixe lists it as
a local branch.

## In Nixe

1. The status bar shows the number of branches waiting. A click opens the Git view.
2. The *Review* section lists each branch with its author, date, commit messages and the number of
   changed notes.
3. Opening a branch lists its notes. The changes are measured against the merge base (for a
   [script branch](#script-branches): its input commit), so what you changed on your own branch in
   the meantime does not show up as a change of the agent.
4. A note shows the line diff (*Source*) or both versions side by side (*Rendered*).
5. *Hunks* lists the blocks of changed lines of a note. Accept or reject each hunk, or the whole
   note. An accepted hunk can be edited before it is applied. Nothing changes in the vault yet, and
   the decisions are saved: an unfinished review is still there after a restart (as long as the
   branch has the same tip).
6. *Finish review* asks for a confirmation, then commits exactly the accepted changes onto your
   branch (`review: accept changes from claude/tidy-inbox`) and deletes the branch locally and on
   the remote. If you rejected everything, nothing is committed and the branch is just deleted. If
   the remote cannot be reached, the commit and the local deletion stand and Nixe says so.
   An accepted note whose path a link (a linked folder or the note itself) leads out of the vault
   stops the whole finish with an error that names it: nothing is written, read or committed.
7. A note you changed since the agent cut its branch is merged line by line. When your changes and
   the accepted ones overlap, Nixe writes nothing and shows both versions of that note: *Keep mine*
   or *Use branch version*, then finish again.

## Script branches

A branch that a triggered script run wrote
([ADR 0011](adr/0011-agent-scripts-in-nixe.md), "Review branch, never the notes") starts with an
**input commit** that adds the arrived file alone and carries the trailer
`Nixe-Script-Input: <vault-relative path>`. When the oldest commit of a branch above the merge base
carries this trailer, the review compares against that commit instead of the merge base: the list, the
note count and the hunks show only what the run changed. The arrived file is in your vault already, so
its accepted hunks merge against its content in the input commit; an unchanged file takes the changes
of the run without a conflict. If you deleted it in the meantime, the accepted version is written as a
new note. If it is there but cannot be read as text (for example not UTF-8), Nixe reports a conflict
and leaves the file as it is. Branches without the trailer are measured against the merge base.

## Snippet for `CLAUDE.md` of the vault

```markdown
## Working in this vault

- Never commit to the branch the user works on. Create a branch named `claude/<topic>` for your work
  (`git switch -c claude/<topic>`) and commit there.
- One topic per branch. Start a new branch for an unrelated change.
- Commit small steps with a message that says what changed and why.
- Push the branch (`git push -u origin claude/<topic>`) when you are done. Do not merge it; the user
  reviews the notes in Nixe and merges.
- Do not delete or rename notes unless the task says so.
```
