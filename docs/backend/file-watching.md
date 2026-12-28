# Live reload

Nixe watches the *currently displayed file* so external edits (another editor, a git
checkout, a build script) show up without the user reloading manually.

## Why watch the directory, not the file

Editors frequently save by writing a temp file and renaming it over the original —
which unlinks the original inode. Watching the file directly would silently stop
working after the first external save. Instead, `watch_file` watches the **parent
directory** non-recursively and filters events by file name:

```rust
let watch = watcher::watch(&[dir], RecursiveMode::NonRecursive, DELAY, move |paths| {
    if paths.iter().any(|p| p.file_name() == file_name) {
        let _ = app.emit(FILE_CHANGED_EVENT, &path);
    }
});
```

All watchers go through `watcher.rs`. It uses the events of the OS (`notify`; nothing polls) and
drops read access: on Linux every open of a file or folder is an event too, and a watcher that
passes it on reacts to its own reads forever. A batch is delivered once no change arrived for the
delay, at the latest after four delays.

A batch also says when events were lost (`Batch.rescan`): `notify` set its rescan flag (the inotify
queue on Linux overflowed, FSEvents dropped events on macOS, the change notifications of Windows
overflowed) or reported an error (on Windows for example a failed read of the notifications). Such a
batch waits for the burst to end, at the latest after forty delays, so that one burst leads to one
read of the folder. The single-file watcher then announces the file, the watcher of the further roots
`roots-changed`.

On Linux, a folder below a recursively watched one that cannot be watched (no permission to read it,
a symbolic link that leads back to a folder above it) does not stop the watch: `notify` watches the
rest and reports an error, so a rescan follows.

The 250 ms debounce absorbs editors that emit several filesystem events per save.

## One watcher at a time

`AppState.watcher` holds a single `Watch`. Calling `watch_file` again — which
happens every time `DocumentService.open()` runs — simply overwrites the `Mutex`'s
content; the old `Watch` is dropped, which stops its `notify` watcher. So only the
file currently on screen is ever watched, and switching documents can't leak watchers.

```mermaid
sequenceDiagram
    participant FS as File system
    participant Notify as notify (OS events)
    participant Deb as watcher.rs (250ms)
    participant Rust as lib.rs
    participant Doc as DocumentService

    Note over Doc,Rust: on DocumentService.open(path)
    Doc->>Rust: invoke(watch_file, path)
    Rust->>Rust: drop old Watch, create new one
    Rust->>Notify: watch(parent dir, NonRecursive)

    FS-->>Notify: write/rename events
    Notify-->>Deb: raw events
    Deb->>Deb: debounce 250ms, filter by file name
    Deb->>Rust: matching event
    Rust-->>Doc: emit("file-changed", path)
    Doc->>Doc: onExternalChange(path)
    alt event path == currently open path
        Doc->>Rust: invoke(read_text_file, path)
        Rust-->>Doc: new contents
        Doc->>Doc: content.set(text)
    else stale event (already navigated away)
        Doc->>Doc: ignored
    end
```

`DocumentService.onExternalChange` double-checks the path because the event and the
navigation that supersedes it can race; a stale event for a file that's no longer open
is simply dropped. When the editor holds unsaved edits, `DocumentService.editorHook` decides
(the tracker classifies the disk text as reload, ignore or conflict): a clean note reloads, a
dirty one asks before it is overwritten. A read that fails outright (file mid-replace) is swallowed too — the
next debounced event picks up the final content.

## Vault-wide watcher

Next to the single-file watcher, `index_start` starts a second watch (300 ms) that watches
the **vault root recursively** (`index/vault_watch.rs`, `watch_vault`). It catches changes of
other editors and `git pull`. One batch goes through three steps:

1. `watch::map_events` turns the raw paths into `VaultChange { path, kind, from? }`. The disk
   decides the kind: a missing path is `remove`, an unknown one `create`, an indexed one
   `modify`. A removed folder removes every indexed file below it.
   `.git/`, `.obsidian/`, `.trash/` and paths outside the vault are dropped.
2. `watch::apply_changes` updates the index in one transaction: changed notes are
   re-extracted, removed ones deleted, a rename moves the row; links are re-resolved when the
   set of files changed. It waits for a running scan (`scan_lock`). See
   [How a batch is applied](#how-a-batch-is-applied).
3. The app emits `vault-changed` with the `VaultChange[]`, so the frontend reads fresh data
   (backlinks, search, tree) after the event.

### How a batch is applied

The disk reads of a batch that only modifies files follow the files it names; building the
resolver of the link targets still grows with the number of files of the vault (every path of the
`files` table is read). `map_events` looks up only the named paths in the index (for a removed
folder, the indexed paths below it). `apply_changes` then takes one of two ways:

- **The set of files stays.** Every change is a `modify` of a file that is still there and not
  ignored, or names nothing the index holds or takes (an ignored file, an empty folder). Only the
  named files are read (`vault::vault_file`: the metadata of the file and of the folders above it,
  and their `.gitignore` and `.ignore` files; no folder is listed). The targets of the links in a
  changed note come from the paths in the `files` table. No link of another note is looked at, and
  a batch with nothing to take writes nothing.
- **Anything else** (a file added, removed or renamed, a `modify` of a file that is gone or ignored
  by now): the vault is walked (`vault::walk_vault`) for the link targets, and after a change of
  the set of files every link is resolved again.

A batch that changes a `.gitignore` or `.ignore` file (also one that renames it to another name)
walks the vault and is followed by a `scan`, so the index drops what is ignored now and takes what is not any more. A change of such a file
above the vault root is not watched; the next scan follows it.

### Which removed and created file are a rename

A removed and a created file of one batch form one `rename` (`from` is the old path) only when they
are the same file. The removed one cannot be read any more, so the index says what it was:

- Both have the same size.
- A note that is not empty: the new file holds the text the index has of the old one. The times do
  not matter, so a note that a `git pull` writes under a new name is followed too.
- An empty file, or one that is no note (an attachment): the new file has the modification time of
  the old one, which a move keeps.
- Neither of the two matches another file of the batch: of two equal notes it cannot be told which
  one moved.

Everything else is a `remove` and a `create`: two unrelated files of one size, a note that was
edited and moved within one batch, and an attachment that was written again under a new name (a
`git pull`, a copy that does not keep the time).

### Lost events and batches that fail

A batch with `rescan` set, and one that cannot be applied (the index cannot be opened or read, or
the transaction fails; the reason is logged), is followed by a scan of the vault
(`index/watch.rs`, `follow_batch` and `rescan`). The app then emits `vault-rescanned` with the
files that differ from what the index held (`create`, `modify`, `remove`; no `rename`). The list
can be incomplete, for example when the scan failed or another scan was quicker, so the frontend
reads the file tree, every open tab of the vault, the scripts and the skills again, besides what it
does for `vault-changed`. The `index-status` follows the scan (`ready`, or `error` with the reason).

### A vault that is not watched

When the watcher cannot start (on Linux for example when the vault has more folders than the inotify
limit allows), the log names the reason, `IndexStatus.unwatched` holds it and the status bar shows
*Vault not watched*. A click runs *Reload*, which reads the note and the vault again (`WorkspaceService.refresh`), which scans it and
tries to start the watcher once more; *Reload file tree* keeps working too. iOS and Android have no
status bar and show nothing.

Folders count too: a new or removed folder without files below it is reported as `create` or
`remove` of the folder path (a removed folder with indexed files is reported through those files).
The temp file of the app's own atomic save (`.<name>.nixe-tmp`, `write.rs`) is dropped like
`.git/`, so a save of the app never loops back as a change.

### What the frontend does with `vault-changed`

| Consumer | Reaction |
|---|---|
| `IndexService.revision` | moves on every batch and rescan: backlinks, search, health and the Git changes view (`GitService.refresh`) read again; an unchanged Git status keeps its object |
| `WorkspaceService.onVaultChanged` | reloads the file tree (expanded folders stay open) when a change is a `create`, `remove` or `rename`; a `modify` never reloads it, so the autosave of the open note does not. Reloads that overlap run once more instead of in parallel |
| `BookmarksService` | follows a `rename` |
| `SavedSearchesService` | reads `.nixe/searches.json` again when a change names it |

A burst (a `git checkout`, an agent run) is one debounced batch of 300 ms, so the tree reloads
once. At most one vault watcher exists: `index_start` replaces `IndexState.watcher` when another
vault opens, which drops (and stops) the old one; it ends with the app.

Live reload of the open note is unchanged: it still uses `file-changed` from `watch_file`.
