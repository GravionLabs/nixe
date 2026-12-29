# Coming from Obsidian

Nixe opens your Obsidian vault as it is. Both apps read the same Markdown files, so you can try Nixe for a week and keep Obsidian at hand, or use both for good.

<Screenshot src="editor-dark.png" light="editor-light.png" alt="A note in the editor with a table, a callout titled Design with a wiki link, a code block and a tag, and the file tree of the vault on the left" caption="Wiki links, callouts, tags and properties work as in Obsidian (demo vault)." />

## Open your vault

1. Commit the vault, or make a copy of it, so you can compare later.
2. Run **Open folder** (`Ctrl/Cmd+Shift+O`) and choose the vault folder.

On the first open Nixe takes these settings from `.obsidian/` into its own file `.nixe/config.json`:

| From Obsidian | In Nixe |
|---|---|
| Default location for new notes | The folder of `Ctrl/Cmd+N` |
| Attachment folder | Where pasted and dropped images go |
| Template folder | **Insert template** |
| New link format (shortest path, relative or absolute) | How new links are written |
| Daily notes: folder, date format, template | `Ctrl/Cmd+Shift+D` |
| Plugin Periodic Notes: folder, format and template of weekly and monthly notes, and of the daily note if the daily notes above set none | [**Open this week's note** and **Open this month's note**](./daily-notes#weekly-and-monthly-notes), `Ctrl/Cmd+Shift+D` |
| Bookmarks | The **Bookmarks** view |

This happens once. After that Nixe reads these settings only from `.nixe/config.json`, never from `.obsidian/`, and it never writes into `.obsidian/`, so Obsidian keeps working as before. **Settings → Vault → Files and links** shows each of these settings; a setting `.nixe/config.json` does not set has its default.

If the vault already has a `.nixe/config.json`, nothing of Periodic Notes is taken over. Set the values by hand: run **Edit vault configuration…** under **Settings → Vault → Vault** and fill in the weekly and monthly notes, or write `weekly` and `monthly` into the file as shown under [Weekly and monthly notes](./daily-notes#weekly-and-monthly-notes).

Quarterly and yearly notes are not supported. The variables of the plugin for weekdays, such as `{{monday:YYYY-MM-DD}}`, stay as text in a template.

## What is the same

- Plain `.md` files in folders; nothing is converted.
- `[[Wiki links]]`, links to headings, `![[embeds]]` and Markdown links. Hover a link with `Ctrl/Cmd` held to preview the note.
- Properties (frontmatter), tags, nested tags, callouts, task lists, footnotes, math and Mermaid diagrams.
- The [Tags view](./tags) with nested tags as a tree. You can [rename a tag](./tags#rename-a-tag) in all notes at once.
- [Bases](./bases): `.base` files with table, card, list and kanban views. Nixe supports the first part of Obsidian's syntax.
- Templates, filled in with the date, the time and the title of the note, and [daily notes](./daily-notes).
- Rename or move a note: Nixe lists the notes whose links it will update and asks first.
- Deleted notes go to the `.trash` folder of the vault.
- Familiar keys: `Ctrl/Cmd+P` the command palette, `Ctrl/Cmd+O` the quick switcher, `Ctrl/Cmd+Shift+F` search, `Ctrl/Cmd+E` source mode, `Ctrl/Cmd+Shift+B` backlinks. Change them under **Settings → Appearance & Behavior → Shortcuts**.

## What Nixe adds

| | |
|---|---|
| [Git sync](./git-sync) | Built in: sync with GitHub, history of every note, conflicts kept as copies. No plugin needed |
| [Changes](./changes) | See and take back what an agent changed |
| [Terminal](./terminal) | A shell in the vault, with a button for Claude |
| [Skills](./skills/) and [agent scripts](./agent-scripts) | Ready-made jobs for an agent: import the inbox, write a meeting note, prepare an exam |
| [Books and PDFs](./books-and-pdfs) | A reader for EPUB and PDF, with highlights in the vault |
| [Web links](./web-links) | Saved pages as notes, with their text |
| [Vault profiles](./create-a-vault) | A new vault with folders, templates and skills in one step |
| [Command line](./command-line) | `nixe search`, `nixe tasks` and more, without opening the app |

## What differs or is missing

| In Obsidian | In Nixe |
|---|---|
| Community plugins | Some run, in the desktop app only; see [Plugins](#plugins) |
| Canvas | Not supported; `.canvas` files stay as they are |
| Dataview queries | Shown as code blocks; use a [base](./bases) instead |
| Bases | Only a part of the syntax |
| Settings changed in Obsidian later | Do not reach Nixe; set them again with **Edit vault configuration…** |
| Themes | Nixe has its own [themes](./themes) and CSS snippets |
| Obsidian Sync | Use [Git sync](./git-sync) |

## Plugins

The desktop app runs plugins written for Obsidian. It offers only a part of Obsidian's plugin API, so a plugin can work in part or not at all. The iPhone, iPad and Android apps run no plugins.

- Nixe loads no plugin from `.obsidian/plugins/`; it only reads the settings file of Periodic Notes, once, on the first open. In the desktop app, choose **Add plugin…** under **Settings → Vault → Plugins** and pick a folder that holds the plugin’s `manifest.json` and `main.js`. Nixe copies them, and `styles.css` if there is one, into `.nixe/plugins/<id>/` of the vault. Its settings (`data.json`) are not copied. A plugin whose id is already in the vault is not overwritten.
- **Remove**, under the plugin in the same list, asks first and then moves its folder, with its settings, to `.trash/` of the vault. Added again, the plugin is off.
- Every plugin is off until you turn it on under **Settings → Vault → Plugins**, on each computer. Nixe asks first, because a plugin can do anything the app can.
- A plugin whose files changed, for example after a sync, is off until you turn it on again.
- The plugins that are on run while their vault is open. Their commands are in the command palette (`Ctrl/Cmd+P`).
- If a plugin that is on used parts of Obsidian’s API that Nixe does not offer, a note below it says how many and names them. The list grows while the plugin runs, for example after one of its commands. **Copy names** copies it for a [bug report](https://github.com/GravionLabs/nixe/issues).
- *Number Headings* and *Calendar* are tested with their released builds. Calendar cannot create folders, so a missing daily note is only created in a folder that exists.

## Use both apps on one vault

That works, because Nixe writes only the notes you edit, the Git data and `.nixe/`.

- **Sync with one tool.** If you used the obsidian-git plugin, let either it or Nixe sync, not both on the same computer.
- **Commit `.nixe/`** with the vault. Other computers then get the same folders and settings.
- **Obsidian's layout files** (`.obsidian/workspace*.json`) change on every click. A vault created by Nixe ignores them in Git; add `.obsidian/workspace*.json` to the `.gitignore` of an older vault.
- **Flashcards and other plugin formats** stay plain text in Nixe. Review them in Obsidian.

## A checklist for the first week

1. Commit the vault so it is clean.
2. Work in Nixe: capture with `Ctrl/Cmd+N`, open today's note with `Ctrl/Cmd+Shift+D`, link with `[[`, search with `Ctrl/Cmd+Shift+F`.
3. At the end of each day, run this in the vault:

   ```bash
   git status
   git diff --stat
   ```

   Expected: only the notes you edited, and `.nixe/` once, after the import. Not expected: notes you did not touch, or anything in `.obsidian/`.
4. Write down every time you had to open Obsidian. If something is missing for you, [tell us on GitHub](https://github.com/GravionLabs/nixe/issues).

## When something goes wrong

| What you see | What to do |
|---|---|
| New notes land in the wrong folder | Check **Settings → Vault → Files and links**, then change it with **Edit vault configuration…** under **Settings → Vault → Vault** |
| A changed Obsidian setting has no effect | Nixe reads only `.nixe/config.json`. Change it there with **Edit vault configuration…** |
| A plugin does nothing | Check that it is on under **Settings → Vault → Plugins** on this computer; an error of the plugin shows there, and so do the parts of Obsidian's API it used that Nixe does not offer |
| A code block shows instead of a Dataview table | Dataview is not supported; build a [base](./bases) |
