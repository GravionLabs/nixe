# Backend (`src-tauri/`)

The Rust core is a single crate, `nixe_lib`, exposing `run()` from `lib.rs`. It holds the
logic of the vault (index, Git, links, export) and gives the frontend safe, narrow access to the
filesystem and the OS. What the webview may read and write: [access.md](access.md).

```mermaid
flowchart TB
    main["main.rs\nnixe_lib::run()"] --> lib

    subgraph lib["lib.rs"]
        Builder["tauri::Builder"]
        State["AppState"]
        Commands["commands/\n#[tauri::command] fns"]
    end

    lib --> menu["menu.rs\nnative Menu + event forwarding"]
    lib --> tree["tree.rs\nlist_dir()"]

    Builder --> SingleInstance["tauri-plugin-single-instance"]
    Builder --> Opener["tauri-plugin-opener"]
    Builder --> Dialog["tauri-plugin-dialog"]
```

## `AppState`

```rust
struct AppState {
    pending_file: Mutex<Option<String>>,
    pending_export: Mutex<Option<cli_export::ExportRequest>>, // desktop
    headless_export: AtomicBool,                              // desktop
    watcher: Mutex<Option<watcher::Watch>>,
    roots_watcher: Mutex<Option<watcher::Watch>>,
    vault_root: Mutex<Option<PathBuf>>,
    open_file: Mutex<Option<PathBuf>>,
    clone_cancel: Arc<AtomicBool>,
    git_hosts: ConfiguredHosts,
}
```

The state is behind a lock or an atomic because Tauri commands may run on any thread:

- `pending_file` — a path waiting to be picked up by `take_pending_file`, set by the CLI-args
  parser, the file-association handler or a second app instance.
- `pending_export` — the export that `nixe export` asked for.
- `headless_export` — the process runs only for a `nixe export` into a file and ends with it.
- `watcher` — watches the folder of the open note (`watch_file`). Opening another file replaces it.
- `roots_watcher` — watches the further roots of the workspace (`watch_roots`), so the file tree
  follows the disk ([workspaces](../workspaces.md)).
- `vault_root` — the vault root that `find_vault_root` returned last; notes below it may be written.
- `open_file` — the note last passed to `watch_file`; it and its siblings may be written.
- `clone_cancel` — set by `git_clone_cancel`, stops the running clone.
- `git_hosts` — the hosts that may receive a token and the client id of the Enterprise host, set by
  `git_set_hosts`. A command takes a copy ([vault-git.md](../vault-git.md#hosts-that-may-receive-the-token)).

A third watcher covers the whole vault and keeps the index current. It is not part of `AppState`
but of the index state (`index_start`, `index/vault_watch.rs`); see
[file-watching.md](file-watching.md).

## Modules

| Module      | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main.rs`   | Binary entry point, just calls `nixe_lib::run()`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `lib.rs`    | App setup (`run()`), `AppState`, CLI/file-assoc glue and the registration of the commands.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `commands/` | The `#[tauri::command]` functions by topic: `export.rs` (pending file and export, `nixe export`, site export), `reader.rs` (data URIs, EPUB and PDF, reading positions, highlights), `files.rs` (read, write, create, rename, trash, list, vault root, conflicts), `vault_git.rs` (Git status, history, review, commit, sync), `vault_ops.rs` (relink, extract, merge, replace, folder roles, attachments), `tags.rs` (rename of a tag), `settings.rs` (settings, appearance, folds, bookmarks, menu shortcuts), `workspace.rs` (workspace roots, own locations, links across roots), `watch.rs` (open file and further roots). `mod.rs` holds `command_handler!`, the one list of the commands every build registers. The tests of `mod.rs` compare it with `handlers.debug.txt` and `handlers.release.txt`, check that every `#[tauri::command]` function is registered and that every command `src/app/core/file/backend-*.ts` calls is in the release list. |
| `menu.rs`   | Builds the native `Menu` (File/Edit/View, +App/Window on macOS) and forwards custom item clicks as a `"menu"` event. On macOS the Edit menu holds Cut, Copy, Paste and Select All: the webview gets these keys only through the menu items. Elsewhere it holds Copy and Select All.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `piped.rs`  | Where piped content (`nixe -`) waits for the viewer: a private per-user cache file ([command line](../cli.md#piped-content)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `tree.rs`   | `list_dir()`: turns a directory into the sidebar's `DirEntry[]`, `.order`-aware.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `bases/`    | Parses `.base` files and answers a table view from the vault index ([bases](../bases.md)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `git/`      | Git of the vault with libgit2 behind `Git2Backend`, one file per topic: `status.rs` (status, `.gitignore` entries), `commit.rs` (commits, author), `lfs.rs` (files of Git LFS, which no commit stores), `operation.rs` (operations, Undo, discard and restore of a note), `history.rs` (note history, deleted and recent notes, vault log), `review.rs` (review branches and their changes). `mod.rs` holds the shared types and re-exports every item, so callers write `crate::git::…`; each file keeps the tests of its code.                                                                                                                                                                                                                                                                                                                                                                                                                                |

Continue with [tauri-commands.md](tauri-commands.md) for the full IPC surface, or
[file-watching.md](file-watching.md) for how disk changes reach the UI.

## Writes of the core

A write of the core never replaces a note with a text computed from an older version of it. An
operation that reads a note and writes it later keeps the text it read and writes through
`write::replace_text_file`, or `write::rewrite_text_file` for an operation over many notes. A note
that changed in between is computed once more from its new text; when that is not possible, or it
changes again, it is skipped and named in the result or the error. The other notes are still
written.

- Find and replace (`vault::replace`): a changed note with excluded matches is skipped, because
  the exclusions number the matches of the old text.
- Rename and move (`vault::relink`): the files have moved then, so folder roles and reading
  positions follow and the commit is made before the error names the notes whose links stayed.
- Dissolving a link collection (`links::collections`): folder roles and colors follow and the error
  names the notes whose links stayed, but no commit is made then.
- Extract and merge (`vault::composer`): a new plan has to give the notes already written the same
  text. A source that cannot be updated keeps its text and is not moved to `.trash/`.
- Rename of a tag (`vault::retag`): computed again from the new text; skipped and named when its
  frontmatter cannot be changed.
- Linking a mention (`vault::mentions`): skipped when the mention is gone from the new text.

## `vault::meta` and `vault::resolve`

`vault/meta.rs` turns the text of one note into `NoteMeta` (`extract`): wikilinks and embeds
(target, heading, block, alias), Markdown links to notes, the other uses of files (`file_links`:
Markdown images, links to other files, link reference definitions, HTML `img src` and `a href`;
URLs and folders are left out; the index stores them as kind `markdown`, so they give backlinks,
broken links and count against unused attachments), inline and frontmatter tags, headings,
block ids, tasks (the line rule of `task-toggle.ts`), typed frontmatter properties (text, number, checkbox, date, list) and aliases. Code
spans, fences and `%%comments%%` are skipped. Invalid frontmatter gives a note without
properties and the warning `invalid-frontmatter`, never an error. Links inside frontmatter
values are not extracted.

What is code is decided in one place, the line scanner `CodeLines`
(`vault/meta/code_lines.rs`), which four callers share: the index (`extract`), the rename rewrite
(`vault::relink::rewrite_lines`), the text the unlinked mentions are searched in (`prose_lines`)
and the removal of comments by the site export (`site::comments`). A fenced block of backticks or
`~~~` counts as code also inside a quote, a callout, a list item or a footnote: its links, tags and block ids
are not read or rewritten, and a `%%` in it (a Mermaid comment) opens no comment. Only the scan of the
tags reads the blocks of a note itself (`vault/meta/blocks.rs`), as it also has to know paragraphs,
indented code and HTML comments: it keeps the open quotes, list items and footnotes
(`blocks/containers.rs`) and follows the rules of the reader for what ends them. A line that holds only a comment is no
text, unless the lines that go on from it end in the underline of a heading.

What a tag is, is decided in one place too (`vault/meta/tags.rs`): the index and the rename of a tag
(`vault/retag.rs`) use the same scanner, which returns the places of the tags
([rules](../tags.md#rename-a-tag)). `vault/meta/targets.rs` blanks what holds none before the scan:
web addresses, HTML tags and comments, and the targets of links and link definitions, as the reader
does. An HTML comment that starts its line and has no end goes on to the end of its quote, item,
footnote or note. The others may span the lines of one paragraph, also in a quote or a list
(`blocks.rs`, `targets/links.rs`). Where a paragraph ends follows from the lines as they stand in
the note: one that holds only a code span or a comment is not blank and does not end it. A link
definition is a block of its own: it ends with its target or, when that closes, its title. Each cell of a table is a
text of its own (`vault/meta/blocks/table.rs`), so no code span or link goes on from one cell in the next.

A rename or move rewrites every form that points to a moved file: `[[wikilinks]]` and
`![[embeds]]`, Markdown links and images (`(dest)` and `(<dest>)`), link reference definitions
(`[label]: dest` and `<dest>`) and HTML `img src` and `a href`, also in a tag over several lines.
Only the path changes; `#heading`, title, alt text, label and other attributes stay. A new name is
percent-encoded where the form needs it (spaces and parentheses outside `<…>`; `&` as `&amp;` and
quotes in HTML). Links in the frontmatter, code and `%%comments%%` stay.
`meta/file_links.rs` returns the spans of the destinations to the index and to the rewrite, so
both find the same links.

A rename in the app refuses a new name with `#`, `^`, `[` or `]`, for notes, files and folders
(`src/app/core/workspace/link-chars.ts`): a link reads them as a heading, a block
or its own bracket. An entry that has one already keeps working: it can be renamed to a valid name,
moved and deleted, and a Markdown link to it writes `#` as `%23`. The backend commands and renames
outside the app are not checked.

In a table Obsidian writes the alias separator as `\|`
(`[[Note\|Alias]]`): the `\` is not part of the target, and the rename rewrite keeps it.

`vault/resolve.rs` resolves a link target to a file. `Resolver::resolve_from(source, target)`
takes the note that holds a wikilink, `resolve_markdown_from(source, path)` the one that holds a
Markdown link; the index (`scan`, `reresolve_all`), the rename rewrite (`vault::relink`) and the
published site use them. Paths and targets are compared in NFC, so a file stored in NFD (old
macOS volumes, zip archives) is found by a link typed in NFC; the result is the path as stored.
Of two files that differ only in normalization, the one with the typed bytes wins. The order:

1. A target starting with `./` or `../` resolves against the folder of the source note only
   (exact, then ignoring case); one that leaves the vault resolves to nothing.
2. A Markdown link path without a leading `/` is tried relative to the folder of the source
   first, so `[x](Note.md)` in `folder/A.md` names `folder/Note.md` before a root `Note.md`.
   A leading `/` starts at the vault root.
3. Otherwise: the exact path from the vault root, then the path ignoring case, then the path or
   basename anywhere in the vault, case-insensitive.
4. Several matches: the file nearest to the source wins, counted in folder steps up to the common
   folder and down again (a sibling is 0). A tie, as from the root to `a/X.md` and `b/X.md`,
   resolves to nothing and is reported as a broken link.

The rename rewrite writes a link in the form of `newLinkFormat` only when that text resolves by
these rules from the note that holds it to the moved file. Otherwise it writes `./` before a
relative path, a root-anchored `/path` in a Markdown link (so `[x](/Note.md)` in `folder/X.md`
when `folder/Note.md` exists) and the full path in a wikilink.

A move, an extract and a merge keep the file every wikilink of the moved text names. Such a
link is resolved from the old place; when the same text still finds that file from the new place
it stays as written, else it is rewritten by the rule above (`[[./Sib]]` after a move to another
folder, a plain `[[README]]` that a nearer `README.md` would take over). Heading, block and alias
stay. Links of other notes to a moved file, relative ones too, are redirected.

`Resolver::resolve(target)` (and `resolve_link`) is for callers without a source note: no
relative path, and an ambiguous name resolves to nothing. `resolveWikilink` of
`wikilink-resolver.ts` follows `resolve_from` when it gets the source note, `resolve` without one
([frontend](../frontend/markdown-pipeline.md#wikilinks-and-embeds-resolved-from-their-note)).

## Vault index (`index/`)

A SQLite file per vault at `<app-data>/index/<vault-hash>.sqlite` (`rusqlite`, bundled). It holds
`files` (scan state, size, modification and creation time), `notes`, `links` (target, resolved path, kind `link`/`embed`/`markdown`),
`tags`, `headings`, `blocks` (block ids), `tasks` (line, state, text, source line, heading, tags as JSON; `index/tasks.rs` lists them), typed `properties` and the FTS5 table `notes_fts` (rowid = note id; columns `title`, `aliases`,
`body`). The search ranks with `bm25`, weighting title over aliases over body (`index/search.rs`
`RANK`); a hit in the title or an alias alone has no body snippet. The match ranges of the snippets
fold case and diacritics like the tokenizer (`diacritics::fold_match`), so `uber` marks `über`. A
highlight file is indexed with
its body only.

A query is an expression (`index/query.rs`, its tokens in `index/query/tokens.rs`: all of, any of,
not, and the leaves text term, `tag:`, `path:`, `file:`, `root:`, property filter, `line:` or
`section:`, and the task operators, the last two kinds holding an expression of text terms and regular expressions, and `/regex/`). Parentheses nest groups in it, at most 64 deep;
`src/app/core/index/search-query.ts` reads the same syntax in the frontend, and
`fixtures/search-syntax.json` checks that both agree. `index/query_eval.rs` answers each leaf with a set of note ids and
combines the sets; `index/search.rs` reads the set of one leaf from SQLite and ranks the notes found
in one `bm25` statement over all terms that are not below a "not". A query that a note without any of
its terms would satisfy finds nothing.

For `line:` and `section:` the index has neither lines nor sections: `index/search.rs` narrows the
notes with FTS5 (what is excluded does not narrow), reads the text of those left and asks
`index/text_match.rs`, which compares words as the tokenizer does. `vault/meta/sections.rs` cuts a
note at its headings, and `index/snippets.rs` marks the lines of the hits.

A `/regex/` leaf (`index/query/pattern.rs`) is compiled once when the query is read, with the
`regex` crate; `^` and `$` are line bounds, also before `\r\n`. An expression that is none ends the
search as `SearchError::Invalid` (command error `invalid-search`, param `reason`) before any note is
read. The leaf reads the text of the notes still possible, so `parse_query` puts the parts that hold
one behind all others, and `Stop` is asked before each note.

For `task:`, `task-todo:` and `task-done:` no note is read: `index/tasks.rs` asks `text_match.rs`
about the `text` of each row of `tasks` in the wanted state.

The
schema version is `PRAGMA user_version`; a different version, or a file that is not a database,
is deleted and rebuilt. The index is derived data and is never written into the vault.

Tags compare without regard to case, by Unicode rules (`index::tags::fold_case`; SQLite's `lower` folds
ASCII only). `tags` stores each tag as written and folded; filters, related notes and the tag list
use the folded form. The list shows the spelling that sorts first by bytes (`Work` before `work`).

`scan` walks the vault (`vault::walk_vault`, which skips `.obsidian/`, `.git/`, `.trash/` and
`.gitignore`d paths) and re-extracts only notes whose mtime or size changed, in one transaction.
When files appear or vanish, all links are resolved again.

The frontend calls `index_start(root)` after the first note is shown; the scan runs on a
background thread and emits `index-status` events (`{state, done, total, notes, error, unwatched}`).
Read commands: `notes`, `note_meta(path)`, `backlinks(path)`, `tags`, `index_status`.

## Photo conversion (`photo.rs`)

`photo::convert_photo(bytes, &dyn HeicDecoder)` turns a photo into a small, upright JPEG
(#947, Feature #591): longest side at most 2000 px, quality 80, EXIF orientation applied.
A JPEG or PNG that is at most 2000 px on its longest side, at most 1 MiB and already upright
comes back as `Converted::Unchanged`; the caller keeps the file. HEIC is always converted, but
the core bundles no HEIC codec: the decoder of the operating system sits behind the
`HeicDecoder` trait. Without one (`NoHeicDecoder`) a HEIC photo gives
`PhotoError::HeicUnavailable` and the file stays as it is. The write paths of the attachments
call it for the inbox ([Inbox conversion](#inbox-conversion-attachmentsrs)).

### Scanned PDFs

`photo::convert_scanned_pdf(bytes, stem, language)` (#948) turns a PDF that holds only images
into one JPEG per page: the one image of each page, scaled down to about 150 dpi of the page
size (never up), named `<stem> – Seite 01.jpg`. The page word is `Seite` for a `de` vault and
`Page` for every other or unset `language` of `.nixe/config.json` (`page_word`). A PDF whose page
content shows text, or whose resources hold a Form XObject (its content may show text), comes back
as `ScanConverted::Unchanged`; every page is checked before any is converted. An encrypted or
unreadable PDF, a page with no image or with more than one (a scan in strips or in layers would
lose content), or an image the core cannot read (JPEG, 8-bit gray or RGB only), is a `PhotoError`
and the file stays as it is. The PDF is read with `lopdf`; nothing is rendered and there is no OCR.

### Inbox conversion (`attachments.rs`)

`save_bytes` (paste) and `import_file` (drop) convert a file before it is written when the target
folder is the folder of the role `inbox` (ADR 0007) and `inbox.convert` of `.nixe/config.json` is
on (#949). The key is a boolean, default `true`; any other value is a warning and counts as
`true` (`Config::inbox_convert`, written by `set_inbox_convert`, command `set_inbox_convert`, which
keeps the other keys and their order). `InboxConverter` sends a PDF to `convert_scanned_pdf` and a
JPEG, PNG or HEIC photo to `convert_photo` (`NoHeicDecoder` on the desktop); any other file is
written as it is. Only the result is written: a photo as `<stem>.jpg`, a scan as one JPEG per page;
a file the module leaves alone (small enough, a PDF with a text layer) is written unchanged. A
conversion error, or a failed write of a converted file (the pages written so far are removed),
writes the original and returns the reason as `warning`; the editor shows it. The commands return
`Attached { paths, warning }`. A dropped file is only read: its source outside the vault is never
changed, moved or deleted; a dropped file that already lies in the vault is not converted. Another
folder than the inbox is written as before. `save_to_inbox` (a photo picked on the phone, #1396) writes into the role
`inbox`, else `Inbox/` (created), and converts there too while `inbox.convert` is on. The converter is a trait (`Converter`), so the tests of
the write paths use a fake one.
