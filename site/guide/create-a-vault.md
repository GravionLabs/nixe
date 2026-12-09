# Create a vault

A vault is a folder of Markdown notes. You can open any folder, but a **profile** gives you a head start: folders, templates, rules for AI agents and the matching [skills](./skills/).

## Choose a profile

| Profile | For | Folders | Skills it installs |
|---|---|---|---|
| **PARA** | Notes for work and life | Inbox, Journal, Projects, Areas, Resources, Archive, Attachments, Templates | [Vault skills](./skills/vault): inbox, clippings, summaries, meetings, decisions, weekly review, recipes, PDF |
| **School** | Pupils | Inbox, Subjects, Sources, Exams, Templates | Inbox and PDF, and the [school skills](./skills/school): summaries, timelines, exercises, flashcards, exams |
| **Teacher** | Teachers | Teaching, Sources, Assessments, Curricula, Classes, Templates | Inbox and PDF, and the [teaching skills](./skills/teach): units, lessons, worksheets, tests |

You can combine profiles, for example PARA and Teacher. Each comes in English and German.

## In the app

1. Run the command **New vault…** (also in the *File* menu).
2. **Choose folder…**: a new or empty folder.
3. Tick one or more types of vault. The end of the dialog lists what will be created.
4. Choose the language of the vault.
5. Optional: paste the URL of an empty Git repository to [sync](./git-sync) with later.
6. **Create vault**.

<Screenshot src="new-vault-dark.png" light="new-vault-light.png" alt="The dialog New vault with a chosen folder, the type PARA ticked, the language English and the list of folders and files that will be created" caption="The dialog lists everything before it creates it." />

Nixe creates the folders, makes the vault a Git repository with a first commit and opens the welcome note. With **Install the skills of the profiles** ticked, a [terminal](./terminal) tab then installs the skills.

::: tip What you need for the skills
[Node.js](https://nodejs.org) for `npx`, which installs them, and an agent that runs them, for example [Claude Code](https://claude.com/claude-code). Some skills also need [PowerShell 7](https://learn.microsoft.com/powershell/) (`pwsh`). The vault itself works without any of these.
:::

## With the vault-setup skill

Use this way for a folder that **already has notes**, or when you work in the terminal anyway. Needed: Nixe 1.26 or newer, Node.js, PowerShell 7 and an agent.

1. Go to the folder and install the skill:

   ```bash
   cd ~/Notes
   npx skills add GravionLabs/nixe --skill vault-setup -y
   ```

2. Start the agent in that folder, for example `claude`, and call the skill with a profile:

   ```
   /vault-setup school -Language en
   ```

3. Open the folder in Nixe with `Ctrl/Cmd+Shift+O`.

It adds what is missing and installs the skills of the profile. Your notes are never overwritten. Look first if your folders already have names of their own: the profile would add its folders next to them.

## From the command line only

The same without an agent, and without the skills:

```bash
nixe vault profiles                                      # what there is
nixe vault setup para --language en --vault ~/Notes --dry-run   # look first
nixe vault setup para --language en --vault ~/Notes
```

## Folder roles

The profile writes down which folder plays which role in `.nixe/config.json`, so skills know where things belong whatever your folders are called. Give a folder of your own a role, with a description that tells the agent what goes there:

```
/vault-setup role recipes Recipes "Recipes I cook"
```

## Your own profile

Set a vault up the way you like it and run **Save vault as profile…**: the layout, without the notes, becomes a profile that **New vault…** offers from then on. Or describe one to an agent with [`/vault-profile`](./skills/vault).

## When something goes wrong

| What you see | What to do |
|---|---|
| The folder is refused | **New vault…** takes an empty or new folder only. For existing notes use [vault-setup](#with-the-vault-setup-skill) |
| "The vault was created, but not put under Git" | The vault is fine; the message says what Git refused |
| `npx` is missing | Install Node.js and run the command that stands in the welcome note or on [Skills](./skills/#install-skills) |
