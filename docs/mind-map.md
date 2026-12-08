# Mind map

A mind map is a tab with the tree of a topic: a note, a tag or a search. Nixe draws it as SVG from the vault index; it is not a Mermaid block and nothing is written to the vault. Desktop only.

## Create one

| Entry point | Start of the tree |
|---|---|
| Command *Create mind map of this note* | the open note |
| *Create mind map* in the context menu of a note in the file tree | that note |
| The button *Create mind map of this search* in the Search view (disabled without a query) | the query; a tag is `tag:#name` |

The same start again focuses its tab. The tab is not restored after a restart.

## The tree

The topic stands left, its branches go to the right. Below a note are its headings (levels 1 to 3, only for the start note), the notes it links to and the notes that link to it. For a search the first level is its hits. The *Depth* choice (1 to 4, 2 by default) says how many levels of notes show; changing it reads the tree again. The limits (20 notes below a note, 200 nodes) are those of the command [`mind_map`](backend/tauri-commands.md); a tree that was cut says so. The tree is read again when the index changes.

A branch folds and unfolds with the mark at its right edge. Depth and folded branches stay while the tab is open.

A click on a note opens it in a new tab, a click on a heading opens the note at that heading (the first one, when two read the same). A click on the topic of a search folds it. A label longer than 26 characters, or too wide for its node, is cut; only such a label has a tooltip with all of it. Labels are plain text.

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
- `src/app/features/mind-map/` — the view
