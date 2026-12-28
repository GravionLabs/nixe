# The Nixe window

A tour of the window: what each part is called, what it does and where to read more.

<Screenshot src="terminal-dark.png" light="terminal-light.png" alt="The Nixe window: the activity bar on the far left, the file tree beside it, the note Ideas in a tab, the narrow bar of the panels on the right, the terminal below the note and the status bar at the bottom" caption="The window with a note and the terminal (demo vault)." />

| Part | Where | What it does |
|---|---|---|
| Activity bar | Far left | Switches the sidebar between the views below, and opens the links, the graph, the daily note, the vault health and the settings |
| Sidebar | Beside the activity bar | Shows the chosen view. `Ctrl/Cmd+B` hides it |
| Tabs | Above the note | A click in the file tree opens a note as a preview (its title is in italics); a double click keeps the tab |
| Formatting toolbox | Bottom of the note | Buttons for bold, lists, links, tables and more |
| Panel rail | Far right | Opens the outline, the properties, the links and the related notes of the open note |
| Terminal | Below the note | A shell in your vault, and agents such as Claude. See [The terminal](./terminal) |
| Status bar | Bottom | The Git branch and sync, suggestions to review, backlinks, the word count and the zoom |

## The views of the activity bar

| View | What you find there |
|---|---|
| Files | The notes and folders of the vault |
| Search | Full-text search over all notes (`Ctrl/Cmd+Shift+F`) |
| Bookmarks | Bookmarked notes, headings and searches |
| Links | Saved web pages |
| Graph | The notes and their links as a picture |
| Bases | [Tables and cards of your notes](./bases) |
| Tasks | [The open tasks of all notes](./tasks) |
| Tags | [All tags as a tree](./tags) |
| Git | [Sync](./git-sync), [changes and suggestions](./changes) |
| Note history | [The earlier versions of the open note](./changes#the-history-of-a-note) |
| Scripts | [Saved agent prompts](./agent-scripts) |
| Skills | [The skills an agent can run in the vault](./skills/) |

Git and Note history show only in a vault that is under Git.

## Two keys to remember

- `Ctrl/Cmd+P` opens the **command palette**: type a few letters of what you want to do. Where this guide says "run the command …", it means this.
- `Ctrl/Cmd+O` opens the **quick switcher**: type a few letters of a note to go there.

## Where to start

New here? [Create a vault](./create-a-vault). You already have one in a Git repository? [Clone it](./git-sync#get-a-vault-that-is-already-on-github). You use Obsidian? Open the same folder with `Ctrl/Cmd+Shift+O`.
