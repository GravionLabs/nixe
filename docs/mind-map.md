# Mind map

A mind map is a tab with the tree of a topic: a note, a tag or a search. Nixe draws it as SVG from the vault index; it is not a Mermaid block, and nothing is written to the vault unless you save it. Desktop only.

## Create one

| Entry point | Start of the tree |
|---|---|
| Command *Create mind map of this note* | the open note |
| *Create mind map* in the context menu of a note in the file tree | that note |
| *Mind map from here* in the menu of a note in the [Graph view](frontend/graph.md) | that note |
| The button *Create mind map of this search* in the Search view (disabled without a query) | the query; a tag is `tag:#name` |

The same start again focuses its tab. The tab is not restored after a restart.

## The tree

The topic stands left, its branches go to the right. Below a note are its headings (levels 1 to 3, only for the start note), the notes it links to and the notes that link to it. For a search the first level is its hits. The *Depth* choice (1 to 4, 2 by default) says how many levels of notes show; changing it reads the tree again. The limits (20 notes below a note, 200 nodes) are those of the command [`mind_map`](backend/tauri-commands.md); a tree that was cut says so. The tree is read again when the index changes.

A branch folds and unfolds with the mark at its right edge. Depth and folded branches stay while the tab is open.

A click on a note opens it in a new tab, a click on a heading opens the note at that heading (the first one, when two read the same). A click on the topic of a search folds it. A label longer than 26 characters, or too wide for its node, is cut; only such a label has a tooltip with all of it. Labels are plain text.

## Save as note

*Save as note* (in the toolbar of the tab, or the command *Save mind map as note* while the tab is active) writes the tree into a new note and opens it in a new tab. The mind map tab stays.

- The file is `<topic> mind map.md` in the folder for new notes, with a number when the name is taken. Nothing is overwritten. The topic is the file name of the start note or the query, without the characters a file name cannot hold.
- The note starts with a Mermaid `mindmap` block of the tree at the chosen depth, folded branches included. An empty heading is a blank node.
- A section *Notes* below it has one wikilink per note of the tree. The links stand outside the block because the index and the rename of a note do not read a code block, and Mermaid offers no click in a mind map: after a rename the link follows and the label in the block does not.
- A name with `#`, `^`, `|`, `[` or `]` gets a Markdown link, because a wikilink cannot hold it. A note of another root of the workspace is listed by its name without a link, because a wikilink does not cross roots.

A saved note is not updated when the mind map changes. A write that fails shows a notice.

## Keys

The tree is one tab stop.

| Key | Does |
|---|---|
| ↑ ↓ | the previous or next node |
| → | unfolds a branch, then goes to its first node |
| ← | folds a branch, else goes to the parent |
| Home, End | the first or last node |
| Enter | opens the note or heading |
| Space | folds or unfolds |

## Code

- `src/app/core/mind-map/mind-map-layout.ts` — the tidy tree layout, a pure function
- `src/app/core/mind-map/mind-map-start.ts`, `mind-map.service.ts` — the start of a tree and the choices of a tab
- `src/app/core/mind-map/mind-map-note.ts`, `mind-map-note.service.ts` — the text of a saved mind map and its write
- `src/app/features/mind-map/` — the view
