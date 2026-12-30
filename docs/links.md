# Links

Links turns the vault into a bookmark library: every saved web page is one Markdown note with
`type: link`. The decisions are in [ADR 0010](adr/0010-links-a-bookmark-library-in-the-vault.md).
This page is the convention that the CLI, the capture window, the browser extension, the MCP tool
and the importers all follow.

## The link note

```markdown
---
type: link
url: https://example.com/articles/vault-first
title: Example Article
tags:
  - reading
saved: 2026-11-20T09:30:00+01:00
status: unread
description: A short article about keeping notes as plain files.
image: https://example.com/images/vault-first.png
favicon: https://example.com/favicon.png
site: example.com
---

> A short article about keeping notes as plain files.

## Notes

## Archive

# Keeping notes as plain files

The reader text of the page as Markdown.
```

### Frontmatter

| Key | Required | Value |
|---|---|---|
| `type` | yes | always `link` |
| `url` | yes | the address of the page, `http` or `https` |
| `title` | yes | the title of the page |
| `tags` | yes | a list; empty when the page has none |
| `saved` | yes | when the link was saved, ISO 8601 with offset (`2026-11-20T09:30:00+01:00` or `…Z`) |
| `status` | yes | `unread` or `read`; a new link is `unread` |
| `pinned` | no | `true` on a pinned link ([Pin](#actions-on-a-link)); Unpin removes the key |
| `description` | no | the description of the page (meta description) |
| `image` | no | the URL of the preview image |
| `favicon` | no | the `http` or `https` URL of the icon of the site: the page's `<link rel="icon">`, else its `apple-touch-icon`, made absolute at clip time; left out when the page declares none |
| `site` | no | the name or host of the site |
| `archive` | no | a list of archive files next to the note, relative to its folder (`.archive/<note stem>.html`; `.pdf` or `.file.<ext>` for a [link to a PDF or an image](#a-link-to-a-pdf-or-an-image)); only when `links.archive` asked for them (or the file is the page) and the file was written (in the app by the [archive queue](#archive-queue-app), after the note) |

An optional key that is empty is left out, not written empty.

### Body

1. **Description quote:** the description as a block quote, when there is one.
2. `## Notes`: the user's own notes; always present, may be empty. A tool never overwrites it.
3. `## Archive`: the reader text of the page as Markdown. Present on every link note; empty when
   the page was not archived. Its passages can be highlighted in the reading view; the highlights
   live in `.nixe/highlights/`, never in the note ([highlights.md](highlights.md#in-a-saved-link)).

The order is fixed so that tools can find the sections by heading.

### File name

The file name is the title plus `.md`. The title is sanitized like `cli_write::note_file_name`
(`src-tauri/src/cli_write.rs`): surrounding whitespace is trimmed, a trailing `.md` is not doubled,
and the characters `\ / : * ? " < > | # ^ [ ]` and control characters are not allowed in a file name
(the tool replaces them; a title that is empty afterwards falls back to the host of the URL). When
a note of that name exists in the folder, ` 2`, ` 3`, … is appended to the name before `.md`
(`Example Article 2.md`). The frontmatter `title` keeps the original title.

### One note per URL

Before a note is written, the URL (the one given, then the canonical one of the page) is
normalized by `links::url::normalize` and looked up among the `type: link` notes (`url`
property). They come from the index, read once per run (`KnownUrls`, see [clip stages](#clip-stages)). The normal form lowercases scheme and host, drops the default port, the
fragment and the trailing slash of the path, sorts the query parameters and removes the tracking
parameters (`utm_*`, `fbclid`, `gclid`, `mc_cid`, `mc_eid`, `ref`, `igshid`; the constant
`TRACKING_PARAMS`). The note stores the normalized URL in `url`. On a match nothing is fetched or
written: `clip` returns `created: false` with the path of the existing note, and `nixe clip`
prints `exists: <path>` (exit code 0; `--open` opens that note).

### Which addresses are fetched

An address that the user gives (`nixe clip`, `nixe import-links`, the New Link dialog, the capture
window, a share on iOS, the [archive queue](#archive-queue-app)) is fetched whatever its host, also
an intranet page. The MCP tool `clip_link` and the browser host take the address from an agent or a
browser message, so they connect to public addresses only (`fetch_public` in
`src-tauri/src/links/fetch.rs`): loopback, private, shared (`100.64.0.0/10`), link-local (cloud
metadata) and reserved addresses are refused, for the page, its images and style sheets and every
redirect (at most 5). They use no proxy of the environment. A refused page gives an error and no
note; a refused asset stays a link in the HTML copy.

### Clip stages

Every entry point (`nixe clip`, `nixe import-links`, the New Link dialog `clip_link`, the capture
window `capture_save_link`, the browser host `clip` and the MCP tool `clip_link`) saves a link
through `links::clip_with` (`src-tauri/src/links/clip_impl/run.rs`), which runs four stages, each a
function with its own tests. `resolve` and `source` are in `clip_impl/stages.rs`, the note stage
`compose` in `links/mod.rs` and `archive_page` in `clip_impl/archive_files.rs`; the clip of the app
(`save_link`) is in `clip_impl/save.rs`:

1. **resolve** (`resolve`): the URL must be `http` or `https`; normalized, it is looked up in
   `KnownUrls`, the link notes of the vault read from the index once (one open, one scan). A match
   ends the clip with `created: false`. An import loads `KnownUrls` once per run and each new note
   joins it, so a second entry with the same URL is skipped. An index that cannot be read costs a
   warning, not the clip.
2. **source** (`source`): the page comes from `Source::Given(html)` (a browser, `--html`),
   `Source::Export(entry)` (an import without `--fetch`: nothing is fetched, the title and the
   description come from the export) or `Source::Fetch` (the network; with an import the entry of
   the export goes along). A failed fetch is a result, not an error: the clip goes on without a
   page and the result carries `fetch_error`. When the page names a canonical address, it is
   looked up too.
3. **note** (`compose`): the metadata and the reader text of the page, the [file name](#file-name)
   in the folder. The title is the one given, else the page's, else (no page) the export's, else
   the URL of a failed fetch, else the host. The description is the one typed by the user, else
   the page's, else the export's.
4. **archive** (`archive_page`): the copies of [`links.archive`](#the-archive-setting), only of a
   page (not of an export or a failed fetch). The note is written last, with their names
   (`write_note`). The app (`save_link`: the New Link dialog and the capture window) skips this
   stage: it writes the note at once without `archive` and hands the copies to the
   [archive queue](#archive-queue-app).

A page that cannot be fetched gives a note titled with the URL, without reader text or archive
files, in the app (`fetchError`, see [New link](#new-link-app)) and in an import (a warning
`saved from the export`, the title of the export). `nixe clip`, the browser host and the MCP tool
(`links::clip`) stop after the source stage instead: they answer with the reason and write
nothing.

## Folders

- **Role `links`:** `.nixe/config.json` → `folders.links`; without an entry the folder is `Links/`
  (see [ADR 0007](adr/0007-vault-configuration-in-nixe.md)). Tools resolve it through the role.
- **Collections:** a subfolder of the links folder is a collection (`Links/Recipes/`). A link note
  may sit in any subfolder; the collection is the folder, not a property. Its color is the one
  thing stored besides the folder ([collection colors](#collection-colors)).
- **`Links/.archive/`:** optional copies of a page next to the reader text, in the `.archive/`
  folder of the folder that holds the note. The folder is gitignored and not synced by Git; use a
  file sync service for it if the files are wanted on other devices. A link note refers to such a
  file by name (`archive` in the frontmatter) only when the file was written on this device.

### The archive setting

`links.archive` in `.nixe/config.json` is a list of the copies a clip stores besides the Markdown
note: `html`, `screenshot`, `pdf`. The default is `[]` (Markdown only). An unknown entry is
ignored with a warning in the log. `screenshot` and `pdf` are made by the desktop app only (below).

```json
{ "links": { "archive": ["html"] } }
```

With `html`, `nixe clip` writes `<folder>/.archive/<note stem>.html`: the page as one file, with
images and style sheets (also their `url(…)`) inlined as data URIs and scripts, event handlers, `javascript:` addresses, frames, `noscript`, comments and meta refresh removed
(`src-tauri/src/links/archive.rs`). The page is parsed as HTML, cleaned as a tree and written out again, and a
Content Security Policy at the top of the file forbids scripts too. An asset that cannot be fetched, is larger than 2 MiB
(`MAX_ASSET_BYTES`) or would take the file over 10 MiB (`MAX_ARCHIVE_BYTES`) stays a link to its
absolute address; a page that is larger than 10 MiB on its own gets no file. A copy that fails
never fails the clip: the note is saved without `archive` and the clip prints a warning.

Before the first file of a folder is written, `<folder>/.archive/` is appended to the `.gitignore`
of the vault when Git does not ignore it yet (`git::gitignore_ensure`; the file is appended to,
never rewritten, under the `# Nixe` comment of [vault-git.md](vault-git.md)).

### A link to a PDF or an image

An answer with `Content-Type` `application/pdf` or `image/*` (png, jpeg, gif, webp, svg+xml) is
the page itself, so the clip stores it unchanged, also without `links.archive`:
`.archive/<note stem>.pdf` or `.archive/<note stem>.file.<ext>` (`jpeg` becomes `jpg`). The `.file.`
keeps an image apart from the screenshot (`<stem>.png`). The file has its own limit
`MAX_FILE_BYTES` (25 MiB, `links/fetch.rs`); a larger one is not stored and gives a note without
`archive` and a warning. The note is named after the file name of the URL (without extension,
percent-decoded), has `site` the host, an empty `## Archive` and the file in `archive`; no reader
text is made (the PDF tab can open the PDF). The `.gitignore` gets the `.archive/` entry as for
the other copies. The card shows an image as its cover with the badge **Image**, a PDF with the
badge **PDF**. An older Nixe shows no badge for the `.file.<ext>` names and its `open_link_archive`
refuses them.

### Screenshot and PDF (desktop app)

With `screenshot` or `pdf`, the [archive queue](#archive-queue-app) of the app (`src-tauri/src/links/render.rs`) loads the
page in a hidden webview, waits for the load event plus 1.5 s, and stores
`<folder>/.archive/<note stem>.png` (viewport width 1280, the full page) and/or `.pdf` next to the
HTML copy; the files are named in `archive`. The webview follows the rule of the web tab (#461): no
capability file names its label (`link-render-*`), so the page has no IPC, and it runs in a private
session without the cookies or storage of the app. A format that the platform cannot make, a page
that does not load within 30 s or a file that cannot be written is logged and becomes
`unavailable` with its reason; the note stays.

On Windows the load event of WebView2 also comes for a navigation that failed, so after the 1.5 s
the app asks for the address of the page (DevTools method `Page.getFrameTree`,
`links/render/devtools.rs`, at most 60 s). A page that did not load (no server, a certificate or
proxy error) gives no copy and no reader text from the page: each format is `unavailable` with a
reason that names the address, the reader text stays as it is, and an older copy stays (**Archive
again**). The same holds when the address itself is a download, with a reason that says so, and when
the check fails. The render window cancels every download and writes no downloaded file; a download
that a loaded page starts on its own is cancelled, and the copies of that page are still made. A
page with an HTTP error status of its own (404) counts as loaded here; the fetch before the render
handles it, as on the other systems.

`nixe clip` has no webview: it saves the note (and the `html` copy) and prints
`the screenshot and pdf archive is made by the desktop app only; skipped` as a warning.

| Platform | Engine | Screenshot | PDF |
|---|---|---|---|
| Linux | WebKitGTK | `webkit_web_view_get_snapshot`, full document | GTK print operation to a file |
| macOS | WKWebView | `takeSnapshot` of the web view at the height of the page, in a window shown outside the screen without focus (a hidden one is drawn only one viewport high); a page higher than 16384 CSS pixels is cut there | the silent print of the [PDF export](export.md) into a temporary file: A4, 18 mm margins, no dialog |
| Windows | WebView2 | `Page.captureScreenshot` of the DevTools protocol with a metrics override at 1280 pixels and the height of the page (the same at every display scale), in a window shown outside the screen without focus and without a taskbar entry; a page higher than 16384 CSS pixels is cut there | the silent print of the [PDF export](export.md) (`PrintToPdf`) into a temporary file: A4, 18 mm margins, no dialog |

### Archive queue (app)

The New Link dialog (`clip_link`) and the capture window (`capture_save_link`) return as soon as
the note is written (the stages resolve, source and note of [clip stages](#clip-stages)). The
formats of `links.archive` of a page go into the archive queue of the app
(`src-tauri/src/links/queue.rs`): one worker, one link at a time, started with the app. In
`links/queue/`: `jobs.rs` holds what is queued and in which order, `worker.rs` makes the copies of
one note, `state.rs` reads and writes the state file and sends the event, `copies.rs` handles the
files in `.archive/` and the change of the note.

- The worker writes each file to `.archive/` (a temp file and a rename) and only then adds its name
  to `archive` of the note. Only that key changes, as with Pin; `## Notes` and every other byte of
  the note stay, and a note that was edited between the read and the write is read again. A crash
  between both leaves a file without an entry, never an entry without a file.
- Before every fetch, render and file the worker checks that the note is still where it was saved
  and holds its URL. A note that was renamed, moved or deleted meanwhile gets no copy under the old
  name, and no dialog: its formats are `unavailable`.
- A page whose fetched HTML gives no reader text (its article is made by scripts) gets it from the
  rendered page: the worker reads `document.documentElement.outerHTML` in the same webview load as
  screenshot and PDF (also without a format in `links.archive`; on Windows with the DevTools method
  `Runtime.evaluate`), makes the reader
  text from it and writes it into `## Archive` only while that section is empty or missing. A
  rendered document of more than 5 MiB, the limit of the fetched page, gives no reader text. A
  failure is logged and leaves the note as it is. `nixe clip` has no webview and behaves as before.
  The read runs in the render window, which has no IPC and a private session. The request does not
  survive a restart of the app.
- The HTML copy uses the page of the clip; after a restart the page is fetched again, and when that
  fails no format is made (the webview would render the error page). The webview of screenshot and
  PDF waits at most 30 s for the page.
- A copy never replaces a file that the note does not list in `archive`: it takes the next free
  name (`<note stem> 2.html`), because the file may be the copy of another note.

The state of every note and format is kept per device and vault in the app data directory
(`vault/<vault hash>/link-archive.json`), not in the note:

| State | Meaning |
|---|---|
| `queued` | waits for the worker |
| `done` | the file is written and named in `archive` |
| `unavailable` | not made, with the `reason`: a platform without the format, a page that does not load, a file or a frontmatter write that failed, a note that moved. It is not tried again on its own |

```json
{
  "root": "/home/me/Vault",
  "notes": {
    "Links/Example Article.md": {
      "url": "https://example.com/articles/vault-first",
      "queued": "2026-12-04T09:30:00+01:00",
      "formats": {
        "html": { "state": "done" },
        "screenshot": { "state": "unavailable", "reason": "screenshot is not available on this platform yet" }
      }
    }
  }
}
```

Every change is sent to the frontend as the event `link-archive-changed` with
`{root, note, formats}` (the canonical vault root, the note below it, the states of all its
formats). Work that is still `queued` when the app quits is taken up again at the next start, the
oldest note first. Every error of the worker is logged and ends as `unavailable`. Links saved while
the app was closed (`nixe clip`, the browser extension, MCP) are not archived by the queue;
[Archive again](#archive-again) makes their copies.

### Archive again

**Archive again** in the **…** menu of a link (command `archive_link_again`) puts the formats of
`links.archive` into the archive queue once more, and the reader text (format `reader` of the state
file) when `## Archive` is empty or missing. What the note has stays until there is something better:

- The page is fetched first. When it does not answer (no network, an HTTP error such as 404), no
  format is made.
- A copy is written under a temporary name and replaces the old file by rename once it is complete.
  A format that fails keeps the old file and its entry and stays `done`; the reason is in the log. It
  is `unavailable` only when there was no old file on this device.
- The reader text is written only under an empty `## Archive` and only when it is not empty.
  `## Notes` and the highlights stay.
- A [link to a PDF or an image](#a-link-to-a-pdf-or-an-image) gets its file again and no other
  format. When its address answers with a page now (a sign-in page), the file is kept and no format
  is made.
- The copies in `archive` tell a file from a page, not the text of the note: a `.file.<ext>` is a
  file, an HTML copy or a screenshot means a page. A PDF that is the only copy counts as the file,
  unless the queue of this device printed it (`print` in the state file, the SHA-256 of the last
  print). So a page whose only copy is a PDF printed elsewhere or by an older Nixe is left as it is.
- A page with an HTML copy or a screenshot, or a known print, whose address answers with a PDF now
  keeps its copies.

## Create a collection while saving or moving (#1007)

The field Collection of **New link** and **Edit link**, and the dialog **Move to collection**, end with **New collection…**. It shows a name field; the new collection goes below the collection that was chosen before (below the links folder when the dialog starts with it, as from the menu). Save checks the name with the rules of `CollectionActionsService` (`collectionName`, taken names), creates the folder with the next free color as the **+** does, and only then writes or moves the note. An invalid or taken name is refused in the dialog with the reason; nothing is created and the note is not written. When the folder exists and the save then fails, the collection stays, the dialog shows the error and the choice is the new collection, so a retry does not create it again; a new link was not written yet, a moved one stays where it was. The Links view does not jump to the new collection from a dialog, except that **New link** shows its card as before. The logic is `CollectionChoice` (`collection-choice.ts`).

## New link (app)

A URL typed or pasted into the palette (one `http` or `https` URL, in a vault) lists **Save as link** first: Enter saves it into the links folder like the paste in the Links view (same toasts; "Already saved" opens the note), Ctrl/Cmd+Enter opens the dialog **New link** with the URL filled in, to choose collection and tags. The key hints of the palette name both keys. Any other text searches as before.

The dialog **New link** saves a URL as a link note in the open vault. It opens with

- the button **New Link** at the top of the [navigation column](#navigation-column),
- the command **New link** (group File) of the palette,
- **New link here** in the context menu of the file tree, on the links folder and its sub folders
  (not on hidden ones such as `.archive`).

| Field | Content |
|---|---|
| URL | required, `http` or `https`; prefilled when the clipboard holds one URL |
| Collection | the links folder or one of its sub folders; starts with the folder of **New link here**, else the collection chosen in the Links view, else the links folder; the list ends with **New collection…** (see below) |
| Tags | Enter or a comma adds one; the tags of the vault are offered for completion |
| Description | optional; empty takes the description of the page |

**Save** (command `clip_link`) clips the page like `nixe clip` and shows progress while the page is
fetched; the dialog cannot be closed meanwhile. It does not wait for the
[archive](#the-archive-setting) formats of `links.archive`: the note is written without them and
the [archive queue](#archive-queue-app) makes them afterwards. Then:

- The dialog closes and the new card shows on the Links page of the chosen collection. With
  formats in `links.archive` the app says "Saved, archiving…"; the files appear in `archive` when
  the queue has made them.
- A URL that a link note holds already ([one note per URL](#one-note-per-url)) opens that note,
  with the message "Already saved".
- A page that cannot be fetched (no network, an HTTP error) is saved with the URL as title and
  without reader text or archive files; the dialog says why and offers **Open note**.
- An address that is not `http` or `https`, or a note that cannot be written, shows the error in
  the dialog, which stays open.

## Links view

The **Links** button of the activity bar (command "Show links", in a vault) opens a tab with the
`type: link` notes of the vault: a navigation column and, beside it, the page chosen there. The tab
is restored with the layout. The list is a [base](bases.md) answered from the index
(`src/app/features/links/links-base.json`), so it follows changes in the vault.

### Navigation column

The column is resized by the [splitter](frontend/README.md#splitters) at its right edge like the table of contents of a book (drag it, or the arrow
keys, Home and End on the separator; 140 to 480 px, default 220, kept per vault as `linksNavWidth`).

- **New Link** opens the dialog [New link](#new-link-app) with the chosen collection.
- **Search for Links** filters the Links page by title, URL, description and tags as you type; every
  word must be found. It adds to the status and to a chosen collection or tag. **Enter** searches the
  same words in the [vault search](frontend/README.md), which reads the text of the notes and so the
  reader text.
- **[Dashboard](#dashboard)** (the default), **Links** and **[Pinned](#pinned-page)** are the
  pages; Links shows every collection and tag. The Pinned entry has the number of pinned links.
- **Collections:** every sub folder of the links folder as a tree, also an empty one, without hidden
  folders such as `.archive` (command `list_folders`). Each has its [color](#collection-colors) and
  the number of links in it and its sub folders. The button before a collection, or Left and Right
  on its row, collapses and expands it. A link note outside the links folder is in no collection.
  **+** beside the heading is **New collection**, and each collection has a
  [menu](#actions-on-a-collection).
- **Tags:** every tag of the link notes, without regard to case, with the number of links that have
  it. Each has a [menu](#actions-on-a-tag).
- A click on a collection or a tag shows the Links page filtered by it, and the title of the page
  names the filter. The chosen entry is marked.
- The entries are one list: Up, Down, Home and End move through it, Enter opens the entry.

### Dashboard

![The Dashboard with colored collections](../site/public/screenshots/links-dashboard-light.png)

- **Tiles:** **Links**, **Collections** (every folder of the tree, also sub folders), **Tags** and
  **Pinned**, each with an icon and its count. Links opens the Links page with every link, Pinned
  the Pinned page. Collections and Tags have no page of their own: they open the Links page and
  move the focus to the first collection or tag of the navigation column. Pinned counts the links
  with `pinned: true`.
- **Recent Links:** the newest links by `saved`, read or not.
- **One section per top-level collection**, in the order of the tree, with its color and name and
  its newest links, those of its sub folders included. A collection without links says so.
- A row holds at most 10 [cards](#cards) and scrolls sideways when they do not fit.
- **View All** opens the Links page (of the collection, in its section) with the status **All**,
  sorted by saved with the newest first, and clears the search.
- A vault without links shows the tiles and how to add one: **New Link**, `nixe clip <url>` or the
  [browser extension](#browser-extension).

### Links page

- The header has the status filter **Unread** (the default, the inbox: every link whose `status` is
  not `read`), **Read** and **All**; the sort by **Saved** (the default, newest first), **Title** or
  **Site**, **Ascending** or **Descending**; and the layout. The status is stored in the
  settings (`linksStatus`), so it survives closing the view and the app; an unknown value reads as
  **Unread**. **View all** of the Dashboard sets it to **All**.
- When the status hides links of the shown collection, tag or search, a line below the header says
  "9 read links hidden" (or "unread") with the button **Show all**, which sets the status to
  **All**. "No unread links." names the hidden read ones the same way.
- The layout is [cards](#cards) or a **table** with the columns title, site, tags, saved and status.
- **Mark read** / **Mark unread** (the [**…** menu](#actions-on-a-link), a button in the status
  column of the table) writes `status` into the frontmatter of the note, like a
  [cell of a base](bases.md#editing-cells).
- A click on a link opens its note in a tab. Ctrl+click (Cmd+click on macOS) opens its `url` in the
  system browser; only `http` and `https` addresses are opened.

### Cards

The cards have one width and fill the row with as many as fit. A card shows, from the top:

| Part | Content |
|---|---|
| Cover | the `image`; without one, or when it cannot be loaded, the screenshot of the [archive](#screenshot-and-pdf-desktop-app) or the image file of a [link to an image](#a-link-to-a-pdf-or-an-image); else a neutral surface |
| Icon | centered on the cover: the `favicon`, for a note without that key `https://<host>/favicon.ico`; a link icon when it cannot be loaded. The webview caches it like the cover images, and an address that failed is not asked for again while the app runs |
| Badges | lower right corner of the cover, one per format the note has: **Reader** (text under `## Archive`), **HTML**, **Screenshot**, **PDF**, **Image** (a [link to an image](#a-link-to-a-pdf-or-an-image)) |
| Title | at most two lines, in the link color; an unread link has a dot and a bold title; a pinned link has a pin before it; beside it the [**…** menu](#actions-on-a-link) |
| Below | the host of the `url` with a link icon, and the tags |
| Footer | the collection with its [color](#collection-colors) and the `saved` date in the date format of the app |

- **Reader** opens the note at `## Archive`. The other badges open the file with the application of
  the system (command `open_link_archive`), which accepts only `.archive/<name>.html`, `.png`, `.pdf`, `.jpg`,
  `.jpeg`, `.gif` or `.webp` next to the note and inside the vault (an archived page asks first,
  [access.md](backend/access.md)); a file that is missing on this device is reported.
- Which notes have reader text comes from the index (command `link_reader_notes`).
- A format the archive queue has not made yet shows a muted badge with a spinner (`queued`), one it could
  not make a muted, struck-through badge with the reason as tooltip (`unavailable`). The states come from
  the command `link_archive_states` and follow the event `link-archive-changed`; the table layout shows the
  same badges in its column Archive. A file in `archive` of the note always wins over the state.

### Pinned page

The links with `pinned: true`, read or not, as cards or a table, with the sort and the layout of
the Links page. The status filter and a chosen collection or tag do not apply.

### Actions on a link

Every card and table row has a **…** menu:

| Entry | Does |
|---|---|
| Edit | opens the dialog **Edit link**: title, URL, description, tags (completed from the tags of the vault) and collection |
| Pin / Unpin | writes `pinned: true` into the frontmatter, or removes the key |
| Mark read / Mark unread | writes `status` |
| Move to collection | a submenu: the links folder and every collection, nested as in the navigation; the collection the link is in is marked and off. A choice moves the note there at once. The palette command *Move link to collection* does the same in a second step: it lists the links folder and every collection (a sub collection by its whole path, the current one left out), and a choice moves the note The submenu and the palette step end with **New collection…**: it opens the dialog *Move to collection* with that entry chosen, the name is typed there, and the link moves into the new collection (below the links folder) |
| Open original | opens the `url` in the system browser |
| Copy URL | copies the `url` |
| Archive again | makes the copies of the page again ([Archive again](#archive-again)); the palette command *Archive link again* does the same |
| Delete | moves the note and its archive files to the trash of the vault without asking; the toast offers **Undo**, which puts the note and the archive files back (also in a vault without Git; the archive files wait in `.trash/.archive/` until then). The palette command *Delete link* does the same |

**Open original**, **Copy URL** and **Archive again** are off for a note without an `http` or `https` address.

### Paste and keys

- **Paste a URL.** Ctrl/Cmd+V on any page of the view (Dashboard, Links, Pinned), with an `http` or `https` URL on the
  clipboard and no input focused, saves it as a link in the chosen collection (the links folder
  without one). It is the save of **New link** without its fields: no tags, no description, and the
  clip stages (fetch, reader text, archive copies) run as for `nixe clip`. A toast says "Link saved."
  or "Saved, archiving…", or why the page was not fetched; a URL that is saved already opens its
  note. On the Dashboard the link goes into the links folder. Any other text and a paste in an input do nothing. A muted line below **New Link** says "or paste a URL with" and shows the keys with `hx-kbd` (Ctrl and V, ⌘ and V on macOS) on every page; the empty states of the Dashboard and the Links page name the paste too. The hint is text only, takes no focus and is translated.
- **Select and act.** A click on a card or row, or an arrow key (←/↑ before, →/↓ after; ↑/↓ move
  by a row of cards), selects it. **Enter** opens it (Ctrl/Cmd+Enter opens the page), **Delete**
  deletes it as the menu does (the toast offers Undo) and **F2** edits its title. The keys are
  ignored while an input, button, menu or dialog has the focus, and with Alt, Ctrl or Cmd
  (except Ctrl/Cmd+Enter, Ctrl/Cmd+A and Shift with the arrows).
- **Select several links.** Ctrl/Cmd+click on a card or table row outside its title adds the link to
  the selection or removes it (on the title it still opens the page). Shift+click and Shift+arrow
  select the range from the last link selected without Shift, Ctrl/Cmd+A selects all shown links, and
  Escape or a plain click go back to one link (a press on a card that is selected with others keeps
  the selection, so that it can be dragged; its release without a drag leaves that card alone). Every selected card or row has `aria-selected` and the
  header says "n selected" while more than one is. The selection holds only shown links: a filter, a
  search or another page drops the others. With several selected, Enter, F2 and the arrows act on the
  link selected last; **Delete** deletes all of them (see below).
- **Actions on several links.** While more than one link is selected a bar above the list
  (`role="toolbar"`, reachable with Tab) shows the number and **Mark read**, **Mark unread**,
  **Pin**, **Unpin**, **Add tag** (a field with the tag completion of the dialogs), **Move to
  collection** and **Delete**. Mark, pin and tag
  write the note of every selected link one after the other with the guarded write of a single
  link; the other tags of a note stay and a tag the note has is not added twice. A note that cannot
  be written (a change on disk, invalid frontmatter) is named with its reason in one message, the
  others are done, and the selection stays on the links that failed. Each write is undone as
  today; there is no Undo of the whole batch, and no removing of a tag from several links.
- **Move and delete several links (#1028).** **Move to collection** of the bar opens the places of
  the submenu of a single link (the links folder and every collection, nested; the collection all
  of them are in is off; there is no **New collection…** here), and a drag that starts on a
  selected card or row moves the whole selection (the drag label says "n links"). **Delete** of the
  bar and the **Delete** key delete the selection; more than one link is deleted only after a
  confirmation that names the number. The batch is one vault operation
  (`LinkActionsService.moveAll` / `deleteAll`, `VaultOpsService.moveLinks` / `trashLinks`, the
  commands `move_links_batch` / `trash_links_batch`, `links/batch.rs`): the notes whose links
  change are listed once for all links and rewritten, each note takes its archive files along as a
  single link does (a taken name gets ` 2`, also between two links of the batch), and in a Git vault
  it is one commit (`move: 5 links -> Links/Read`, `delete: 5 links`). The toast offers one
  **Undo**: it moves exactly the links that moved back to their places with their archive files,
  or puts every deleted note and its archive files back from the trash (`restore_links_batch`),
  also in a vault without Git; this is again one commit. A link that cannot be moved or deleted (a
  missing or locked file, a taken place on Undo) is named with its reason in one message, the
  others are done, Undo covers only those, and the selection stays on the links that failed. A
  link in the chosen collection already stays where it is.
- **Single keys.** With a link selected: **R** marks it read or unread, **P** pins or unpins it,
  **M** opens Move to collection, **E** the edit dialog, **C** copies the URL and **O** opens the
  original page; each does what its entry of the "…" menu does, and the menu shows the key beside
  the entry. **/** focuses Search for Links and **N** opens New link. After **R** on the Unread
  page the selection moves to the next link (the previous one at the end), so an inbox is worked
  through with R and the arrows. No key acts with Ctrl, Cmd or Alt, or while an input, button, menu
  or dialog has the focus; with several links selected the letters do nothing.
- The fixed keys are listed in *Settings → Shortcuts* under "Links view (fixed keys)"; they cannot
  be changed.

The title is edited in place, as a file name in the file tree: **F2** on the title of a card or table
row, or a double click on it, turns it into a field. **Enter** (or leaving the field) saves,
**Escape** cancels, an empty title is refused in the field. Saving does what the dialog does for a
new title (see below). A click on a title opens the note after a short wait, so that a double click
does not open it. The dialog stays for the URL, description, tags and collection.

- **Save** of the edit dialog writes only the changed properties; an emptied description removes
  the key. The text of the note, also the description quote, stays. A title needs text, a changed
  URL must be `http` or `https` (it is stored as typed).
- A new title renames the note like a [clip](#file-name) names it; another collection moves it. A
  name that a note or another archive file has there gets ` 2`, ` 3`, …. Links to the note are
  rewritten as for a rename in the file tree, which lists them first; when that is declined, nothing
  is saved. The archive follows as for a [move in the file tree](#archive-files-follow-the-note).
- **Delete** moves the note to `.trash/` and the archive files to `.trash/.archive/`, which is
  added to the `.gitignore` when Git does not ignore it yet.
- Undo of such a rename or move (Git vaults) brings the note and its archive files back. Undo of a
  delete from the version history brings the note back; the archive files stay in `.trash/.archive/`
  (the **Undo** of the toast moves them back).

The same actions are commands of the palette (group File) while the active tab holds a link note:
**Edit link**, **Pin link** / **Unpin link**, **Mark link read** / **Mark link unread**, **Move link
to collection**, **Open original page of the link**, **Copy link URL**, **Archive link again** and **Delete link**.

### Actions on a tag

A tag in the navigation column has a menu: a right click, the menu key, Shift+F10 or the **…** button at the end of its row. **F2**, a double click on the name or **Rename** edits the name in place (**Enter** applies, **Escape** or leaving an unchanged name drops it); a name with a space or a comma, or an empty one, is refused with the reason below the input. A leading `#` is dropped.

| Entry | Does |
|---|---|
| Rename | rewrites `tags` in the frontmatter of every link note that has the tag (without regard to case); the new name shows with the old count. Renaming to an existing tag merges both: each link has the tag once, at the place of its first one |
| Remove from all links | asks first with the number of links, then removes the tag from their frontmatter |

Only link notes change, and only their frontmatter, never the tags of other notes of the vault. Nested tags are not treated separately: renaming `work` leaves `work/next`. To rename a tag in every note, in the text as well and with its nested tags, use **Rename…** in the Tags view ([tags.md](tags.md#rename-a-tag)). Each note goes through the write of cell editing (`NoteEditService.editProperty`): a note open in an editor takes the change in its buffer, any other is changed only while the disk still holds what was read. A note that cannot be written (unsaved changes, a conflict, invalid frontmatter) is named in a toast and skipped; the others are changed. In a Git vault the open changes are committed first (`git_checkpoint`), then the written notes are one operation commit (`git_commit_operation`, kind `tags`) and the toast offers **Undo**; without Git there is nothing to undo.

### Actions on a collection

**New collection** (the **+** of the navigation column) adds an input row to the list, as in VS Code;
with a collection chosen the row sits below it and creates a sub collection of that one. **Enter**
creates the folder in the links folder (or in the chosen collection); **Escape**, an empty name or
leaving the field cancels. The new collection gets the next free [color](#collection-colors) and is
selected. **F2**, a double click on the name or **Rename** in the menu edits the name of a collection
in place, with the same keys. A name is refused, and nothing is created or renamed, when it is empty,
holds `\ / : * ? " < > | # ^ [ ]` or a control character, starts or ends with a dot, or is taken by a
folder (in any case) or file there; the reason shows below the input, which stays open.

The menu of a collection opens with a right click, the menu key, Shift+F10 or the **…** button at the end of its row (shown on hover and while the row or the button has the focus; Tab reaches it and Enter or Space opens the menu; the count stays beside it; a click on it does not show the collection):

![The menu of a collection with its colors](../site/public/screenshots/links-collection-menu-light.png)

| Entry | Does |
|---|---|
| Rename | renames the folder; the links to its notes are rewritten as for a rename in the file tree, which lists them first, and the colors of the collection and its sub collections stay with them |
| Move… | opens a dialog that starts with the folder the collection is in (**Move** then only says so on the field); the targets are the links folder and every collection but this one and its sub collections, see [Moving a collection](#moving-a-collection). When the collections cannot be listed, the dialog says so and offers **Retry** |
| Color | a submenu: **Default** or a color of the palette; the current one is marked |
| New subcollection | **New collection** in this one |
| Delete | removes the collection, see below |

#### Moving a collection

A collection moves into another one or to the top level with **Move…** of its menu, or by dragging its row (with the mouse or a pen; a touch scrolls) onto another collection, or onto the heading **Collections** for the top level. A drop on itself, on one of its sub collections or on the folder it is in already does nothing. The move is the one of a folder in the file tree (`VaultOpsService.move`): the links to its notes are rewritten after the usual question, which can be declined; the colors of the collection and its sub collections, the chosen collection and the collapsed ones follow; in a Git vault it is one commit and **Undo** is offered. When the target has an entry of the same name, nothing moves and the message names it. Collections have no order of their own, and none leaves the links folder.

#### Deleting a collection

**Delete** on an empty collection (an empty `.archive/` counts as empty, and so does a `.DS_Store`)
moves the folder to the trash of the vault. On another one it asks first. On confirm all notes, sub
collections, archive files and other files move into the parent (for a top-level collection the
links folder), the links to them are rewritten and the empty folder goes (command
`dissolve_collection`). `.archive/` is merged file by file; the files keep their names, so the
`archive` entries of the notes, which are relative to the folder of the note, still find them. When
the parent has a note, folder or file of one of the names (in any case), also in its `.archive/`,
nothing moves and the message names the clashes. In a Git vault the move is one commit that Undo
takes back; the ignored archive files stay in the parent.

### Archive files follow the note

A link note that is renamed or moved, also in the file tree, alone or with others, takes its
archive files into the `.archive/` folder of its new place: they are named after the note and
`archive` follows. Nothing is overwritten; a taken name gets ` 2`, ` 3`, …. A file that another
link note of the old folder uses stays there and the moved note gets a copy. A file that is not on
this device keeps its entry. The files are ignored by Git, so the commit of the operation lists them
(`Nixe-Archive:` lines) and Undo moves them back.

### Archive folders that move

Deleting or renaming a collection, and renaming or moving a folder in the file tree, move the
`.archive/` folders below it. Each one that holds files gets its new path appended to the
`.gitignore` before the open changes are committed (`links::ignore_moved_archives`). The entry is
therefore not part of the operation commit: no archive file is committed, and Undo keeps the entry.
Undo of a rename or move of a folder moves its archive files back too. Names with `[`, `*`, `?`, `\`, or a leading `#` or `!` are escaped. The entry
of the old path stays.

### Drag and drop

A card or table row dragged onto a collection moves the note there with its archive files, like
**Move to collection**: the links to the note are rewritten, and a name that is taken there gets
` 2`. Dropped on the **Links** page entry it moves into the links folder itself. A drag that starts
on one of several selected links moves all of them as one operation with one Undo (see *Move and
delete several links*). A drop on its own
collection, or anywhere else, does nothing; Escape ends the drag. The drag works with a mouse or
pen, not by touch, and is built on pointer events, because HTML5 drag and drop does not work on
Windows while the window takes dropped files (`dragDropEnabled`).

### Collection colors

The palette has the theme colors **red**, **orange**, **amber**, **green**, **teal**, **blue**,
**violet** and **pink**. The color shows in the navigation column, on the Dashboard and on the
cards. It is stored in `.nixe/config.json`, keyed by the collection path below the links folder:

```json
{ "links": { "colors": { "Recipes": "orange", "Recipes/Cakes": "teal" } } }
```

- A collection without a stored color (an existing folder, an import, a folder made outside Nixe)
  shows the neutral default color, and nothing is written for it. An unknown value reads as the
  default color.
- **New collection** stores the first palette color that no collection uses, else the least used
  one.
- A rename or move of the folder inside Nixe, also in the file tree, moves the keys in the same
  operation; deleting it or moving it out of the links folder removes them. A folder renamed
  outside Nixe loses its color.
- The other keys of the file stay, in their order. An invalid file or one with a newer
  `schemaVersion` is not written.

## Browser extension host

`nixe native-host` is the Native Messaging host of the browser extension. The browser starts it;
it reads and writes frames on stdin and stdout: a 32-bit length in native byte order, then that
many bytes of UTF-8 JSON. It is not meant to be run by hand.

| Message | Answer |
|---|---|
| `{type: "clip", url, title?, html?, tags?, folder?, vault?}` | `{ok: true, path, created, vault}` (`path` is vault-relative) or `{ok: false, error}` |
| `{type: "vaults"}` | `{ok: true, vaults: [{name, path, folder, folders}]}`: `folder` is the links folder, `folders` its sub folders |

- `clip` does what `nixe clip` does: `html` is read like the file of `--html`, a URL that a link
  note holds already gives that note (`created: false`).
- The host writes only into the vaults of the saved workspaces and `folder` must be the links
  folder or below it. `vault` is the path (as `vaults` answers it) or the name of one of them;
  without it the first. A name is unique only within a workspace: one that several vaults have is
  refused with an error.
- A message over 8 MiB (`MAX_MESSAGE_BYTES`) is answered with an error and ends the session; an
  unknown `type` answers an error.

**Install:** the menu item "Install browser extension support…" (Nixe menu on macOS, Help menu
elsewhere) writes a small launcher (`nixe-native-host`, `.cmd` on Windows) into the app data
directory and the host manifest `app.gravionlabs.nixe` for each installed browser. Running it
again rewrites the same files.

| | Chrome, Edge, Brave | Firefox |
|---|---|---|
| Manifest field | `allowed_origins` (`chrome-extension://<id>/`) | `allowed_extensions` |
| Linux | `~/.config/google-chrome`, `microsoft-edge`, `BraveSoftware/Brave-Browser` `/NativeMessagingHosts/` | `~/.mozilla/native-messaging-hosts/` |
| macOS | `~/Library/Application Support/{Google/Chrome, Microsoft Edge, BraveSoftware/Brave-Browser}/NativeMessagingHosts/` | `~/Library/Application Support/Mozilla/NativeMessagingHosts/` |
| Windows | manifest in the app data directory, key `HKCU\Software\{Google\Chrome, Microsoft\Edge, BraveSoftware\Brave-Browser}\NativeMessagingHosts\app.gravionlabs.nixe` | key `HKCU\Software\Mozilla\NativeMessagingHosts\app.gravionlabs.nixe` |

On Linux and macOS a browser whose profile folder does not exist is skipped. The extension IDs
are the constants `ALLOWED_CHROMIUM_EXTENSIONS` and `ALLOWED_FIREFOX_EXTENSIONS` in
`src-tauri/src/native_host.rs`; they still hold placeholders until the extension is published.

## Browser extension

The extension (`extension/`, one MV3 code base for Chromium and Firefox; `pnpm --filter
nixe-extension build` writes `extension/dist/<browser>/`) saves the current tab through the
native host above.

- **Toolbar popup:** the title (editable), tags (comma separated), the folder (the links folder of
  each vault and its sub folders, from `{type: "vaults"}`) and Save. With several vaults each entry
  starts with the vault name; vaults of the same name also show the end of their path that tells
  them apart (`notes (work/notes): Links`). The popup sends the path of the chosen vault. It
  answers "Saved: <note>" or "Already saved: <note>".
- **Rendered HTML:** Save reads `document.documentElement.outerHTML` of the tab with
  `scripting.executeScript`, so a page behind a login is saved as you see it. This happens only on
  that click: the extension holds `activeTab`, no host permission.
- **Context menu:** "Save link to Nixe" on a link saves that URL without HTML; the result shows as
  a badge on the toolbar button.
- **Host missing:** when the browser cannot find the native host, the popup says so and links to
  this section; install it with "Install browser extension support…" (see above).

## Share from iOS

Android writes the same queue from its own share target
([android.md](android.md#share-to-nixe)); the entry format and the app's side below hold for both.

On the iPhone, "Share → Nixe" in the share sheet of Safari or another app saves a link (#945) or up
to 20 images, which arrive shrunk in the inbox (#1398).
Two processes take part: the share extension (`src-tauri/gen/apple/ShareExtension/`, bundle id
`dev.nixe.app.share`) and the app. Both have the app group `group.dev.nixe.app` in their
entitlements; the queue is the folder `share-queue/` in its container.

- **Extension:** it takes the shared `http(s)` URL (a URL item, or a text that is one URL) and
  the title the sharing app gives (`attributedTitle`, else `attributedContentText`) and writes
  one entry per URL as `<milliseconds>-<index>-<uuid>.json`, first under `.partial` and then renamed, so
  the app never reads half an entry. It shows no view and closes at once; the page is not
  fetched there. A shared image (up to 20 per share, `NSExtensionActivationSupportsImageWithMaxCount`)
  is copied as its file (`loadFileRepresentation`, never decoded: the extension has little memory)
  to `<id>.image` and gets an `image` entry of version 2; an image over 50 MB is skipped.
- **Entry, version 1:** `{"version": 1, "url": "…", "title": "…", "shared": "<RFC 3339>"}`;
  `title` and `shared` may be missing. A link; the iOS extension writes it for links.
- **Entry, version 2:** `{"version": 2, "kind": "…", …}`, for writers that share more than links.
  `shared` may be missing everywhere.

  | `kind` | Fields | Becomes |
  |---|---|---|
  | `link` | `url`, `title` (optional), `shared`: as in version 1 | a link note |
  | `text` | `text`, `subject` (optional), `shared` | a new note in the capture inbox ([Capture](capture.md#shared-text-and-images)) |
  | `image` | `file`, `name` (optional), `shared` | an image in the inbox |

  `file` is the plain name of the image file that lies next to the entry in `share-queue/` (not
  `.json`); the writer writes it before it renames the entry to `.json`. `name` is the name it
  gets in the inbox, else `file`.
- **App:** `main.mm` hands the container to the core as `NIXE_APP_GROUP_CONTAINER`.
  `links::share::drain` (`src-tauri/src/links/share.rs`) reads the entries in name order when a
  vault opens (`find_vault_root`) and when the app comes back to the foreground
  (`RunEvent::Resumed`; on Android `WindowEvent::Resumed`), into the open vault. Each URL becomes a link note in the links folder
  ([Folders](#folders)). The app fetches the page with the HTTP client of the clip
  (`links::fetch`, `ureq` with rustls, built on iOS too, #946): the title of the page, its
  description, image, icon and site name and its reader text under `## Archive` fill the note like
  a desktop clip; the screenshot, PDF and HTML copies need the desktop. A page that cannot be
  fetched (offline, an error status, a timeout) still gives a note with the URL and the shared
  title (else the host), no reader text and the reason as a warning in the log. `saved` comes from
  `shared` (else now), `status` is `unread`. A URL saved
  already ([One note per URL](#one-note-per-url)) gives the existing note and no second one.
  Afterwards a message says *N shared items saved to the inbox* (saved entries and links a note
  held already; skipped ones do not count) and the note of the last link or text entry opens.
- **Without a vault** the entries wait. The start page of the mobile app then says *N shared items
  wait: open or clone a vault, they go into its inbox.* It asks the command
  `share_queue_pending` (the entries a run can read) and listens to the event
  `share-queue-pending`, which a return to the foreground without a vault sends. Opening a vault
  saves them and sends `share-queue-saved`.
- **Removal:** an entry, and the image file of an `image` entry, is removed only after its note or
  image is written (or its note found); a crash in between gives at most a second note or image.
  An entry that cannot be read, has another or no `version`, an unknown `kind`, no `http(s)` URL,
  an empty `text` or no image file is skipped with a warning in the log and stays in the folder
  (an app of a later version may read it); the others are saved. A note or image that cannot be
  written leaves its entry for the next run.
- The notes go with the next sync of the vault like any other note.

## Link clicks in rendered Markdown

Every place that shows rendered Markdown (the reading view, the rendered diff of the compare and
review tabs, the skill page, a script result, the hover preview) handles link clicks with
`LinkClickService` (`src/app/core/links/link-click.service.ts`). The webview never follows a link.

- A note opens in a tab (Ctrl/Cmd+click: a new one), a PDF or an EPUB in its tab, `http`,
  `https`, `mailto` and `tel` addresses in the system browser. Other schemes are ignored.
- A relative link resolves against the file it is written in (the compared note, the `SKILL.md` of a
  skill). A script result has no file: its relative links open nothing.
- Only the reading view creates the note of a wikilink that has no target, opens a `.epub` on the
  web in the reader and opens another local file in the application of the system. Elsewhere a link
  to such a file does nothing.
- The diff and the skill page go through Angular's sanitizer, which drops `data-target`;
  `keepWikiTargets` carries it in the `href`. It also drops heading ids, so a `#heading` link does
  nothing there.

## Example notes

`fixtures/vault/Links/` has two link notes that the Rust and TypeScript tests use: `Example
Article.md` (read, with an archive) and `Unread Page.md` (unread, no archive).

## Import

`nixe import-links <file>` creates link notes from a browser bookmark export, a Pocket export, a Raindrop CSV, a Linkwarden JSON backup, a Wallabag JSON export or an Omnivore ZIP export
(see [cli.md](cli.md)). Folders become subfolders, dates `saved`, tags tags; a Wallabag entry brings its extracted text as the reader text and its star as `pinned: true`; an Omnivore entry brings its reader text and the notes of its highlights file; the code is in
`src-tauri/src/links/import/` and the test files in `fixtures/import/`.

## Export

In the app: the palette command **Export links as bookmarks…** (group File) writes the whole links
folder, and **Export as bookmarks…** in the menu of a collection only that collection and its sub
collections. Both ask for the file with the save dialog (default name `<vault> links.html`); a
cancelled dialog writes nothing. A toast says how many links were written, or why it failed. The
command `export_links` runs the same code as the CLI.

`nixe export-links` (see [cli.md](cli.md)) writes the link notes as a Netscape bookmark HTML file
(`<!DOCTYPE NETSCAPE-Bookmark-file-1>`, UTF-8), the reverse of the import. Chrome imports it under
Settings → Import bookmarks and settings → Bookmarks HTML file; Firefox reads the tags too.

- The links folder is one top folder named after the vault; each collection is a folder
  (`<DT><H3>`), nested as in the vault, empty ones left out. With `--folder <collection>` only that
  collection and its sub collections are written, in their place below the top folder.
- A link is `<DT><A HREF ADD_DATE TAGS>title</A>`, with `<DD>description` when there is one;
  `ADD_DATE` is `saved` in epoch seconds. Text and attributes are HTML-escaped.
- The notes come from the index, newest `saved` first (without a date last). A note without an
  `http(s)` `url` is left out and counted. Status, pin and reader text have no place in the format
  and are not exported.
- The code is `src-tauri/src/links/export.rs`; its tests parse the file again with
  `links::import::parse`.
