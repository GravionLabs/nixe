# Skills

A skill teaches an AI agent one job in your vault: import the inbox, save a recipe, write a meeting note. You call it by its name, `/vault-inbox`, and the agent knows what to do and where things belong.

Nixe brings skills in three groups. Each page lists what they do, with calls to copy:

- [Vault skills](./vault) for every vault
- [School skills](./school) for pupils
- [Teaching skills](./teach) for teachers

## Run a skill

You need an agent, for example [Claude Code](https://claude.com/claude-code).

1. Open **Skills** in the activity bar. It lists the skills of this vault.
2. Click one to see what it does, with examples.
3. Press **Run…**

<Screenshot src="skill-tab-dark.png" light="skill-tab-light.png" alt="The Skills view: the list of skills on the left and the tab of a skill with the buttons Run, Copy call and Open SKILL.md and two examples" caption="A skill with its examples (demo vault)." />

4. Fill in the arguments, if it takes any, and press **Run**.

<Screenshot src="skill-run-dark.png" light="skill-run-light.png" alt="The dialog that runs a skill: the agent Claude Code and the field Arguments with the text update" caption="Choose the agent and the arguments." />

A [terminal](../terminal) tab opens, where the agent works and asks when it needs to know something. You can also type the call, for example `/vault-inbox`, into an agent that already runs.

Nixe can start Claude Code, GitHub Copilot CLI, OpenCode and Codex. Choose yours under **Settings → Vault → Agent for skills**.

## An example: empty the inbox

1. Throw everything into the folder *Inbox*: photos of a whiteboard, PDFs, quick notes.
2. Run `/vault-inbox`.
3. The agent reads it all and shows a table: what it found, and where it would put it.
4. Say yes, or correct it ("the second one belongs to the kitchen project"). Nothing is filed before you agree.

## Install skills

A vault made from a [profile](../create-a-vault) has its skills already. To add one to any vault you need [Node.js](https://nodejs.org). In the terminal:

```bash
npx skills add GravionLabs/nixe --skill vault-recipe -y
```

Several at once:

```bash
npx skills add GravionLabs/nixe --skill vault-inbox vault-clip vault-summarize -y
```

The Skills view shows a new skill at once.

## Update skills

Run the command **Update vault skills**. Nixe then offers to run `/vault-setup update`, which brings the rules of your vault up to date as well.

## Write your own

A skill is a folder with a file `SKILL.md`. Save this one as `.agents/skills/book-note/SKILL.md`; agents that look elsewhere, such as Claude Code, need it in `.claude/skills/` instead:

```markdown
---
name: book-note
description: Write a note about a book I finished. Use for "/book-note" or "I finished a book".
argument-hint: '<title>'
---

# book-note

The book: `$ARGUMENTS`

1. Ask me for three things that stayed with me and a rating from 1 to 5.
2. Write `Books/<title>.md` with the properties `author`, `status: read`, `rating` and
   `tags: [book]`, and my three points as a list.
3. Link other notes of the vault that fit.

Never overwrite a note that exists.
```

Add a file `EXAMPLES.md` with a heading and a call per example, and Nixe shows them with buttons to run them.

## Skill or agent script?

| | Skill | [Agent script](../agent-scripts) |
|---|---|---|
| Runs | In the terminal, as a conversation | In the background |
| Asks you back | Yes | No |
| Good for | Jobs with decisions | One answer about the open note |
| Starts by itself | No | Yes, when a file arrives in a folder |
