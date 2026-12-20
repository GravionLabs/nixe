---
title: Nixe
template: splash
head:
  - tag: title
    content: Nixe
hero:
  actions:
    - text: Download
      link: /download
      variant: primary
    - text: Read the guide
      link: /guide/
      variant: secondary
    - text: Source on GitHub
      link: https://github.com/GravionLabs/nixe
      variant: minimal
vpHero:
  name: Nixe
  text: Your notes as plain Markdown files
  tagline: A desktop and phone app for a vault of Markdown notes, with an editor, links and backlinks, search and Git sync. It works on the same files as Obsidian, so both apps can use one vault.
  backdrop: true
  frame: true
features:
  - title: Markdown, rendered
    details: CommonMark and GFM with tables, task lists, footnotes and syntax highlighting, Mermaid diagrams and LaTeX math.
  - title: Editor
    details: Live preview or source, switched with one key. Changes are saved automatically and a file that changes on disk is reloaded.
  - title: Links and backlinks
    details: Wiki links between notes, the backlinks and outgoing links of the open note beside it, and a quick switcher over note names and aliases.
  - title: Search
    details: Search the whole vault from the sidebar, with the matches grouped by note.
  - title: Git sync
    details: Clone a vault, see what changed and sync it with Git. Nixe writes only the notes you edit and the Git metadata.
    link: /guide/git-sync
  - title: Books and PDFs
    details: EPUB books and PDFs open as tabs. A selection becomes a highlight, with a comment if you want one.
  - title: Links
    details: Saved web pages in collections with tags, and a reading view that takes highlights too.
  - title: Tasks and bases
    details: The open tasks of all notes in one list, and your notes as tables and cards.
    link: /guide/tasks
  - title: Terminal and skills
    details: A shell below your note, with agents such as Claude and ready-made skills for your vault.
    link: /guide/skills/
  - title: Agent scripts
    details: Scripts of the vault run an agent on a note or a folder. A script is shown and trusted before its first run.
    link: /guide/agent-scripts
  - title: Light and dark
    details: Follows the system or is set by hand, with themes and CSS snippets of the vault.
---

## What is Nixe

Nixe is an app for macOS, Windows, Linux, Android (a signed [APK](./guide/android)) and the [iPhone](./guide/iphone) (in testing), built with Tauri and Angular, that views and edits a folder of Markdown notes, a *vault*. The notes stay plain `.md` files in your folder: Nixe keeps its index and caches in the app data directory, never in the vault.

<Screenshot src="editor-dark.png" light="editor-light.png" alt="The Nixe window: the file tree of the vault on the left and the note Nixe open in the editor, with a table, a callout, a code block and links to other notes" caption="A note in the editor, with the file tree of the vault on the left (demo vault, follows the site theme)." />

## Download

<Downloads />

See [Download](/download) for the installers per platform and how to verify them.

## A look around

### Links and backlinks

Notes link to each other with `[[wiki links]]`. The panel beside a note lists the notes that link to it with the line of each link, its outgoing links and the unlinked mentions.

<Screenshot src="backlinks-dark.png" light="backlinks-light.png" alt="The note Helix with the backlinks panel on the right: two backlinks from Home.md and Projects/Nixe.md with their lines, one outgoing link and the unlinked mentions" caption="The backlinks and outgoing links of the open note (demo vault, follows the site theme)." />

### Search

`Cmd/Ctrl+Shift+F` searches the vault. The results are grouped by note, with each match in its line.

<Screenshot src="search-dark.png" light="search-light.png" alt="The search view in the sidebar with the query Nixe: 7 results in 5 notes, each note with its matching lines and the match marked" caption="A search over the vault (demo vault, follows the site theme)." />

### Books and PDFs

An EPUB book opens as a tab with its table of contents, a PDF with page navigation and zoom. Select a passage to highlight it, with or without a comment.

<Screenshot src="epub-reader-dark.png" light="epub-reader-light.png" alt="An EPUB book in a tab: the table of contents with two chapters on the left and the text of chapter 1 beside it" caption="A book in the EPUB reader (sample book, follows the site theme)." />

<Screenshot src="pdf-highlight-menu-dark.png" light="pdf-highlight-menu-light.png" alt="A PDF in a tab with a selected passage and a menu that offers Highlight and Highlight with comment" caption="A selection in a PDF becomes a highlight (sample PDF, follows the site theme)." />

### Links

The Links view keeps saved web pages: a dashboard with the recent ones, collections, tags and pinned links.

<Screenshot src="links-dashboard-dark.png" light="links-dashboard-light.png" alt="The Links dashboard: counts of links, collections, tags and pinned links, the recent links as cards and the collections Reading and Recipes with their tags in the list on the left" caption="The dashboard of the Links view (demo data, follows the site theme)." />

### Agent scripts

A script of the vault runs an agent on the open note or on a folder. Nixe shows what a script does and asks before its first run; the result appears beside the note.

<Screenshot src="script-result-dark.png" light="script-result-light.png" alt="The note Nixe with the result of the script summarize in the panel on the right: a summary with three points and the open tasks" caption="The result of a script beside its note (demo data, follows the site theme)." />

### Settings

Theme, density, fonts and zoom, and the settings of the editor, the vault, sync and agent scripts in one searchable view.

<Screenshot src="settings-appearance-dark.png" light="settings-appearance-light.png" alt="The settings view on the Appearance page: theme, density, UI font and the zoom, font and size of the notes, with the tree of the settings pages on the left" caption="The Appearance page of the settings (follows the site theme)." />

## Learn more

- [Guide](/guide/): step by step, from the first vault to agents that work on your notes
- [Download](/download) per platform
- [Changelog](https://github.com/GravionLabs/nixe/blob/main/CHANGELOG.md)
- [Source and issues on GitHub](https://github.com/GravionLabs/nixe)
