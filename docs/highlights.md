# Highlights

A highlight marks a passage of a book (EPUB), a saved link or a PDF, with an optional comment.
Every highlight is one Markdown file in the vault, so it travels with Git and two devices that each
add one never conflict. The source itself is never changed. The decision is
[ADR 0015](adr/0015-highlights-one-markdown-file-each-in-the-vault.md); the store is
`src-tauri/src/highlights.rs` (#822), the commands are in
[backend/tauri-commands.md](backend/tauri-commands.md) and wrapped in `core/file/backend.ts`.

## Folder

```text
<vault>/.nixe/highlights/<readable name>-<FNV-1a of key>/<id>.md
```

- The **key** of a source is `<root name>:<path relative to root>`, e.g. `Books:Novels/Emma.epub`.
  The vault is the vault of the window, as for the reading position (`.nixe/epub/`, `.nixe/pdf/`).
- The **folder name** is the last part of the key (letters, digits and dots; at most 40 characters)
  and the 64-bit FNV-1a hash of the whole key in 16 hex digits: `Emma.epub-1f0c9a7d3b2e4c55`. It
  never contains a path separator or `..`.
- The **id** is `<UTC time YYYYMMDDTHHMMSSZ>-<6 random hex>`, e.g. `20261202T101500Z-0a1b2c`. A
  command refuses any other shape, so an id cannot point outside the folder.
- `.nixe/highlights/` is committed ([vault-git.md](vault-git.md)).

## File format

```markdown
---
type: highlight
kind: epub
root: Books
path: Novels/Emma.epub
created: 2026-12-02T11:15:00+01:00
cfi: epubcfi(/6/14[chap05]!/4/2/16,/1:0,/1:58)
---

> Emma Woodhouse, handsome, clever, and rich,
> with a comfortable home and happy disposition

My comment, over
several lines.
```

- Frontmatter: `type: highlight`, `kind` (`epub`, `link`, `pdf`), `root`, `path`, `created` (ISO
  8601 with offset) and the anchor keys of the kind. Values are written as YAML, so quotes, colons,
  brackets and line breaks are quoted where needed.
- Body: the quote is the leading block quote (`> ` per line, `>` for an empty line); everything after
  it is the comment, which may be empty. Line breaks are `\n`; leading and trailing empty lines of
  the quote and the comment are dropped.

### Anchors per kind

| Kind | Keys | Meaning |
|---|---|---|
| `epub` | `cfi` | the EPUB CFI of the range |
| `link` | `url`, `prefix`, `suffix` | text quote anchor on the saved page: the quote with the text just before and after it. `url` is the URL of the link note; `list` with that URL also finds the highlights stored under an older path of the note |
| `pdf` | `page`, `prefix`, `suffix` | text quote anchor on the page (from 1) |

`add` keeps only the anchor keys of the kind and refuses a highlight without its anchor (`cfi`,
`url`, a `page` of at least 1), without a quote, without a source or over 256 KB.

## Commands

| Command | What it does |
|---|---|
| `highlight_add` | writes a new file with a fresh id and the current time; never overwrites an existing file |
| `highlight_list` | the highlights of a source by id; with `url` also the `link` highlights of that URL under another path |
| `highlight_get` | the highlight of an id, from any source folder |
| `highlight_set_comment` | replaces the comment; the rest of the file stays |
| `highlight_remove` | deletes the file (Git history keeps it); an empty source folder goes with it |

Writes are atomic: the text goes to `.<id>.md.nixe-tmp` and is then moved into place, so a reader sees
the old or the new file, never a part. A file is only changed or removed by a command that names its
id.

A **damaged file** (no frontmatter, YAML that does not parse, a missing key or anchor, no quote, a
Git conflict marker `<<<<<<<`, an unreadable or oversized file, a name that is no id) stays on disk,
is skipped by `list` and read as none by `get`; it never fails `list`. Fix or delete it by hand.

The demo build answers the commands from memory (`src/demo/nixe/highlights.ts`).

## In the EPUB reader

A book tab highlights a passage (#823). Five commands of the group *Edit*, in the palette only while
a book tab is active (`core/highlights/epub-highlight.commands.ts`):

| Command | Shortcut | What it does |
|---|---|---|
| *Highlight selection* | `Mod+Shift+H` | stores the selected passage without a comment and draws it |
| *Highlight selection with comment* | none | asks for the comment first; Cancel writes nothing |
| *Edit highlight comment* | none | opens the comment of the highlight that the selection overlaps |
| *Remove highlight* | none | deletes the highlight that the selection overlaps; the toast offers Undo, which stores it again with a new id |
| *Create note from highlights* | none | writes or updates the note with all highlights of the book and opens it (#826, [below](#note-of-the-highlights)) |

- **Selection:** read from the frames of the book when the command runs (`renderer.getContents()`,
  `doc.getSelection()`), so no event of the sandboxed frame is needed (WebKit bug 218086). Its ends
  are moved into the first and last text node (`textBounds`, `core/epub/epub.ts`): foliate-js gives
  a range that ends at an element (Select all, a triple click) a CFI without character offsets,
  which resolves to nothing. The anchor is `view.getCFI(index, range)`, the quote the text of the
  range. *Edit* and *Remove* take
  the oldest stored highlight whose range shares text with the selection; a range that only touches
  it does not count.
- **Nothing is written** without a selection (a caret is none), in a fixed-layout book (foliate-js
  has no overlay there) and in a book outside every root (a downloaded book has no root-relative
  key); a message says why. *Edit* and *Remove* without an overlapped highlight say so.
- **Drawing:** foliate-js annotations (`addAnnotation`, `deleteAnnotation`). Each section that is
  laid out fires `create-overlay`; the reader adds the highlights of that section again, so they
  show after reopening, paging, a chapter change and a restyle, in paged and scrolled mode.
  `draw-annotation` paints them with `Overlayer.highlight` in `--nixe-highlight-color` at 50 %
  opacity ([theming.md](theming.md)).
- **Invariants:** only stored highlights are drawn: a failed write shows a message and draws
  nothing; a removal undraws only after the file is gone. The highlights load with the reading
  position when the book opens; a load that ends after the tab switched to another book is dropped.
- **Shared parts:** `core/highlights/highlights.service.ts` (`HighlightsService`) wraps the store
  with its failures as messages and opens the comment dialog
  (`features/highlights/highlight-comment-dialog.component.ts`, `askComment`); it knows no source
  kind, so saved links and PDFs reuse both.

The context menu and the header menu of the reader are in [frontend/epub.md](frontend/epub.md#menus-824).

Specs: `features/epub/epub.component.spec.ts`, `core/highlights/*.spec.ts`,
`features/highlights/highlight-comment-dialog.component.spec.ts` and `e2e/epub.e2e.ts` (highlight
with the shortcut, reopen, remove).

## In the PDF tab

A PDF tab highlights a passage too (#829), with the same five commands, the shortcut `Mod+Shift+H`
and the same entries (`core/highlights/epub-highlight.commands.ts` hands them to
`PdfViewerHandle.highlights` while a PDF tab shows its pages). The PDF file is never written: the
highlights live in `.nixe/highlights/` like those of a book.

![The highlight menu of a PDF](../site/public/screenshots/pdf-highlight-menu-light.png)

- **Anchor:** `page` (from 1) and a text quote of the text of that page: the quote with up to 32
  characters before (`prefix`) and after (`suffix`) it (`core/highlights/text-quote.ts`), never
  screen rectangles. The page text is built the same way from the text layer that PDF.js draws (a
  span per text item, a `<br>` at the end of a line, `layerText`) and from `getTextContent()` of the
  page (`contentText`, `core/pdf/pdf-highlights.ts`); white space counts as one space. Of several
  places of the quote on the page, the one whose text before and after matches best is drawn.
- **Selection:** the selection of the document inside the pages. The palette, the header button
  and a menu entry take it away before a command runs, so the tab keeps the last selection of its
  pages (`selectionchange`); a click into the pages that selects nothing forgets it.
- **Nothing is written** without a selection, for a selection across pages (*A selection across
  pages cannot be highlighted*), on a page without text, a scan (*This page has no text layer (a
  scan): it cannot be highlighted*; checked on the page of the selection, else the page at the top
  of the view, with `getTextContent()`), and for a PDF outside every root. *Edit* and *Remove* take
  the oldest highlight of the page whose quote shares text with the selection.
- **Drawing:** a layer `.nixe-highlights` in each page div of PDF.js, under the text layer (the text
  stays selectable), with a rectangle per line in `--nixe-highlight-color` at 50 % opacity
  (`src/pdf-viewer.css`). The rectangles are shares of the text layer, so they stay on the text
  while PDF.js scales a page. The layer is drawn again whenever PDF.js draws the page or its text
  (`pagerendered`, `textlayerrendered`: a zoom, a page scrolled back into view) and is replaced as a
  whole, so a highlight never shows twice. The highlights load when the viewer mounts; only stored
  highlights are drawn, a removal undraws only after the file is gone.
- **Menus:** a right click on a selection offers *Highlight* and *Highlight with comment*; a right
  click or a click on a highlight shows its comment, *Edit comment* and *Remove highlight*. The
  header button *Highlights* has every entry, *Create note from highlights* last. Elsewhere the
  right click is the one of the WebView.

Specs: `core/pdf/pdf-highlights.spec.ts`, `core/highlights/text-quote.spec.ts`,
`features/pdf/pdf-highlight-layer.spec.ts`, `features/pdf/pdf.component.spec.ts` (*highlights*) and
`e2e/pdf.e2e.ts` (shortcut, every zoom step, reopen, removal through the palette, the menus, no write
of the PDF).

## In a saved link

The reader text of a link note ([links.md](links.md)) is highlighted in the reading view (#827): the
text under `## Archive` of a note with `type: link`, found by the rule of
`links::cards::has_reader_text` (the first line that is `## Archive` after trimming its end). The
HTML, screenshot and PDF copies in `.archive/` open in the system app and get no highlights; the
editor shows none. The note file is never changed: the passages are drawn into the rendered view.

- **Commands:** the five commands of the book (*Highlight selection*, `Mod+Shift+H`, *with
  comment*, *Edit highlight comment*, *Remove highlight*, *Create note from highlights*) are in the
  palette while the active tab shows a link note in the reading view
  (`core/highlights/epub-highlight.commands.ts`, `ViewerHandle.linkHighlights`). They act on the
  selection of the view. A selection that starts above `## Archive`, no selection and a link note
  outside every root write nothing and say why; *Edit* and *Remove* take the oldest drawn highlight
  that shares text with the selection.
- **Context menu:** a right click on a selection of the reader text offers *Highlight* and
  *Highlight with comment*; on a highlight (or a selection that overlaps one) its comment, *Edit
  comment* and *Remove highlight*, as in a book. Elsewhere the menu of the engine shows.
- **Anchor:** `url` (the `url` of the note), `quote`, `prefix` and `suffix` (32 characters of the
  text before and after it). The text is the rendered reader text as a reader sees it: each run of
  white space is one space and two blocks are apart by a line break, so a quote crosses bold text,
  links and paragraphs (`core/highlights/text-quote.ts`, pure). Embedded notes, diagrams, bases,
  code block buttons and fold markers are not part of it.
- **Finding it again:** of all places of the quote (white space compared as one space) the one
  whose text before and after matches the prefix and the suffix best; the first on a tie. A quote
  that is no longer in the text is not drawn; its file and its entry in the highlights note stay.
- **Loading:** with the note, by its root, path and `url`, so the highlights of a renamed or moved
  note are found (`highlight_list` with `url`). A change of the path, of `type` or of `url` loads
  again; any other change of the text only draws again.
- **Drawing:** the found passages are wrapped in `<mark class="nixe-highlight">` (one per text node,
  `data-highlight-id`) after every render (open, live reload, theme change, embeds and diagrams
  done); the marks of the render before are removed first, so none is drawn twice. A link inside a
  mark still opens; task boxes and embeds are not touched. The color is `--nixe-highlight-color` at
  50 % ([theming.md](theming.md)). `features/viewer/link-highlights.ts` (`LinkHighlights`) does the
  work for `ViewerComponent`.

Specs: `core/highlights/text-quote.spec.ts`, `features/viewer/viewer-link-highlights.spec.ts`,
`core/highlights/epub-highlight.commands.spec.ts`. Screenshot: `link-highlight-menu`.

## Passage link

A note links to a highlight by the link to its source with the fragment `#highlight=<id>`:

- inside the same root, a relative Markdown link: `[Open passage](../Books/Emma.epub#highlight=20261202T101500Z-0a1b2c)`
- into another root: `[[Books:Novels/Emma.epub#highlight=20261202T101500Z-0a1b2c]]`

The link carries the id, not the anchor: the reader looks the id up and goes to its anchor.

**Opening (#825).** A click on such a link in the viewer or the editor (a Markdown link with a path with
spaces, a wikilink into the vault or into another root) calls `EpubTabsService.open(path, { highlight })`, for a PDF `PdfTabsService.open(path, { highlight })` (#829).
`highlightIdOf` (`core/highlights/highlight-link.ts`) takes the fragment only when it has the shape
`highlight=<id>`, so any other fragment of a book link is ignored and `highlight=` is never read as a
heading. `HighlightsService.resolve(id)` is the one lookup by id: it gives the highlight with the
kind of its source (`epub`, `link`, `pdf`), so saved links, PDFs and search reuse it.
Whether it belongs to the open book or PDF, and the message when it does not, is decided by
`matchHighlight` (`core/highlights/highlight-source.ts`), which both services use through
`HighlightsService.resolveIn`.

- The book opens at the passage over the saved reading position (`Tab.epubTarget`, taken by the
  reader when it mounts); a book that is open already is focused and the reader calls
  `view.goTo(cfi)` (`EpubReaderHandle.showTarget`). The jump is saved as the new position.
- An unknown or removed id, or one of another book or kind, opens the book as without the fragment
  and shows a message; a wikilink to a book creates no note.
- **PDF (#829):** the PDF opens at the page of the highlight over the saved reading position
  (`PdfFile.target`, taken when the viewer has its pages); an open PDF is focused and goes there
  (`PdfViewerHandle.showTarget`). Once PDF.js has drawn the text of that page, the passage is
  scrolled to a third of the view. An id of another source or kind opens the PDF as without it and
  says so, as for a book.

- **Link notes (#827):** a link to a note with `#highlight=<id>` (the Markdown link of the
  highlights note, or a wikilink `[[Links/Title#highlight=<id>]]`) opens the note in the reading
  view (`TabsService.openPreview` and `openInNewTab` leave the editor of that tab) and scrolls to
  the first mark of the highlight; the fragment is never read as a heading. A highlight that is not
  drawn (its quote is no longer in the text, or no highlight has the id) says so once the note and
  its highlights are loaded.

## Note of the highlights

*Create note from highlights* (#826) writes a note with every highlight of a source and opens it.
Sources: books, link notes (#827) and PDFs (#829). It is a command of the group *Edit* (`create-note-from-highlights`, in the
palette while a book or PDF tab or the reading view of a link note is active, no default shortcut) and the last entry of the header menu *Highlights* of the reader and of the PDF tab.
`core/highlights/highlights-note.service.ts` (`HighlightsNoteService`) does the work, the pure
parts are in `core/highlights/highlights-note.ts`; neither knows a reader, so saved links and PDFs
pass their own source.

```markdown
---
type: highlights
highlights_of: "Books:Novels/Emma.epub"
---

<!-- nixe:highlights:start -->

> Emma Woodhouse, handsome, clever, and rich,
> with a comfortable home and happy disposition

[Open passage](../Books/Novels/Emma.epub#highlight=20261202T101500Z-0a1b2c)

My comment, over
several lines.

<!-- nixe:highlights:end -->
```

- **Which note:** `<source title> highlights.md` (characters a file name cannot hold dropped; a
  number is appended when the name is taken) in the folder for new notes (`new_note_location`),
  with `type: highlights` and `highlights_of: <root>:<path>` (the key of the source). A later run
  finds it by `highlights_of` through the vault index (`notes_by_property`), so a renamed or
  moved note is still the one; the note written in the running session is also known before the
  index has seen it. A candidate is read and used only when its frontmatter has both properties
  with exactly that key.
- **A link note** is named after its `title`; its highlights are listed with its `url`, so those
  stored under an older path count, and their passage links point to the path the note has now.
- **Block:** each highlight once, in reading order (`inReadingOrder`: the CFI compare of
  foliate-js for books; for PDFs the page, then the place of the quote in the page text, which the
  PDF tab reads with `getTextContent()` and passes as `HighlightsSource.positions`; then the id,
  which starts with the time), as its quote
  (a block quote), its [passage link](#passage-link) (relative inside the vault, a wikilink into
  another root) and its comment. Without highlights the block is the two markers only. A marker
  inside a quote or a comment is written as `<!-- nixe: highlights:… -->`, so it never ends the
  block.
- **Update:** only the text between the start and end marker of the last block is replaced; the
  text outside it stays byte for byte, the block takes the line ending of the note (`\r\n` or
  `\n`). Added, changed and removed highlights show; a run without changes writes nothing.
- **A deleted marker:** when the last start marker is not followed by the last end marker (one of
  them was deleted), nothing is cut: a new block is appended at the end of the note and a message
  says so. The next run replaces that block.
- **No highlights:** no note is created and a message says so; an existing note gets an empty
  block.
- **Safe writes:** a new note is created with `create_file` (never overwrites) and filled with
  `replace_text_file`. An existing note is changed with `replace_text_file` against the text that
  was read, so a change on disk in between is not overwritten (a message asks to run again). When
  an editor holds the note, the change goes through its `editText`: its unsaved changes stay, and
  an editor that waits for a choice about a change on disk gets nothing. A failure to read the
  highlights writes nothing, so an empty block never replaces them.
- **Outside the vault:** a book outside every root has no highlights and gets no note; without a
  vault the command says so.

Specs: `core/highlights/highlights-note.spec.ts`, `core/highlights/highlights-note.service.spec.ts`,
`features/epub/epub.component.spec.ts`.

## Rename and move (#1651)

A rename or move of a book or a PDF in the app (`rename_path`, and `rename_role_folder` for the
folder of a role, both `vault::ops::rename`) takes its highlights and its reading position along,
and a folder takes those of every book and PDF below it:

- Each highlight file keeps its id, its quote and its comment; it moves into the folder of the new
  key and its `path` is rewritten (`highlights::rename`). An emptied folder is removed. A damaged
  file stays where it is, as does one whose id the new folder holds already: nothing is
  overwritten.
- The position file (`.nixe/epub/`, `.nixe/pdf/`) takes the name of the new key and its `path` the
  new path (`reading::rename`); a position at the new key is replaced. A damaged file stays.
- Only keys of the vault root (`<name of the vault folder>:<path>`) follow. A book of a further root
  nested in the vault is keyed by that root and is not touched. Link highlights stay: they are found
  by their `url` ([above](#anchors-per-kind)).
- It runs inside the operation, so in a Git vault the rename, the highlights and the positions are
  one commit and *Undo* moves all of them back. A failure leaves the rename done and says
  *renamed, but the highlights and reading positions could not follow*; a file is always written at
  the new place before the old one is removed.
- A rename outside the app is not followed: the watcher reports changed paths, not renames. The
  highlights of such a book stay under its old key until it is renamed back.

Specs: `highlights.rs`, `reading.rs` and `vault/ops.rs` (`a_moved_book_keeps_its_highlights_…`,
`a_renamed_folder_takes_the_highlights_and_positions_…`).

## Index and search (#828)

Highlight files are indexed as Markdown files (`vault::walk_vault` and `index::watch` walk
`.nixe/`; no new kind and no schema change) and found by their quote and comment:

- The **app search**, `nixe search` and the MCP `search` find a new, changed and removed highlight
  without a restart: the watcher applies the file change like any other. A hit of a highlight
  carries `highlight` (`id`, `kind`, `root`, `path` of the source); its `title` is the name of the
  source and the search view shows the source path instead of the file path.
- **Opening a hit** in the app opens the source at the passage: a book through
  `EpubTabsService.open(path, { highlight })`, a PDF through `PdfTabsService.open(path, { highlight })`
  (#829), a saved link note without the jump until its reader takes it. A source that is gone, or outside every root of the window, opens the
  highlight file itself.
- **Agents:** the `path` of a hit is the highlight file; `read_note` of it returns
  the quote, the comment and the source from the file.
- **Not notes:** a highlight file is only in the full text. It is absent from the quick switcher,
  link completion, backlinks, unlinked mentions, tag counts, properties (so Bases), the notes lists
  of the CLI and MCP, and the vault health (orphans, duplicates, broken links). The index stores no
  links, tags, properties or headings for it, and `Resolver` never resolves a link to it
  (`index::is_highlight`, `NOT_HIGHLIGHT`).
- **`.gitignore`:** the walk honors it, so a vault whose `.gitignore` ignores `.nixe/` has no
  highlights in the index: no search finds them. The files stay on disk.

Specs: `index/tests.rs` (`highlight_files`), `features/search/search.component.spec.ts`.
