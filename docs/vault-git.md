# What a vault commits

Nixe's Git sync commits the whole vault. This page lists what belongs into the Git history of a
vault and what does not, and gives the `.gitignore` block that keeps the rest out. See
[ADR 0007](adr/0007-vault-configuration-in-nixe.md) for the reasons behind `.nixe/`.

## Committed

| Path | Why |
|---|---|
| notes (`*.md`) and attachments | the content |
| `.nixe/config.json` | the vault layout, the same on every machine |
| `.nixe/bookmarks.json` | the bookmarks of the vault |
| `.nixe/searches.json` | the saved searches ([frontend/saved-searches.md](frontend/saved-searches.md)) |
| `.nixe/workspace.json` | the folders added to the vault ([workspaces.md](workspaces.md)) |
| `.nixe/epub/` | the reading positions of EPUB books, so they travel to the other machines ([frontend/epub.md](frontend/epub.md#reading-position)) |
| `.nixe/pdf/` | the reading positions of PDFs, likewise ([frontend/pdf.md](frontend/pdf.md#reading-position)) |
| `.nixe/highlights/` | the highlights of books, saved links and PDFs, one file each, so two devices that add one never conflict ([highlights.md](highlights.md)) |
| `.poimen/config.json` | the configuration of the agent panel for the vault |
| `.order` | the manual order of notes and folders |
| `.attachments/` | the attachment folder of the vault |
| `.claude/settings.json` | the shared settings of the agent |
| `.claude/skills/` | the skills of the vault |
| `skills-lock.json` | the pinned versions of the skills |

## Not committed

| Path | Why |
|---|---|
| `.nixe/local/` | state of one machine |
| `.*.nixe-tmp` | temp file of an atomic save |
| `.trash/` | deleted notes of this machine |
| `Links/.archive/` | HTML copies of saved web pages; added when the first one is written (`links.archive`, [links.md](links.md)) |
| `.DS_Store` | macOS folder metadata |
| `.stfolder/` | marker folder of Syncthing |
| `.stversions/` | file versions of Syncthing |
| `.obsidian/workspace*.json` | open tabs and layout of Obsidian, changes on every click |
| `.claude/settings.local.json` | personal settings of the agent |

Committing the rest of `.obsidian/` is the user's choice: Nixe never writes it and reads no
setting from it. It only marks the vault root and is imported once into `.nixe/` when the vault
is opened ([ADR 0007](adr/0007-vault-configuration-in-nixe.md)); a value changed there later does
not reach Nixe, so the layout to commit is `.nixe/config.json`.

Conflict copies are notes: commit them, the user resolves them. The index, the caches, the folds,
the window state and the app settings are not in the vault at all (they live in the app data
directory).

## Repositories inside the vault

Nixe does not commit a repository inside the vault: a folder with its own `.git`, such as a cloned
project or a linked worktree (`.claude/worktrees/x`). **Back it up on its own**, with its own
remote; the vault's history holds none of its files, not as a submodule entry either. Commit, sync,
rename and the other operations take everything else, and the Git view does not count the folder as
a change. A submodule the vault already records stays recorded, and notes the vault committed
before their folder got its own `.git` stay part of the vault.

## Git LFS

libgit2 runs no filters, so Nixe cannot turn a file into the pointer of Git LFS. A commit or sync
therefore **never stores the raw content of a file** that `.gitattributes` gives `filter=lfs`
(`git/lfs.rs`, #1854). Commit such a file with Git and `git-lfs`; Nixe runs neither, and it uploads
and downloads no LFS object.

- **Commit and sync** leave a changed or new LFS file out and take every other change. The file stays
  as it is in the folder. The Git view names the files and offers no discard for them, and the sync
  result names them. When nothing else changed, **Save** makes no commit and says why; with a remote,
  **Save and sync** still syncs.
- **Committed as usual:** a deletion, and a file that holds a pointer (not downloaded, or staged by
  Git with LFS). After a rename of a downloaded file, the removal of the old path is committed, the
  new path is not.
- **No change:** a file whose content is exactly what its committed pointer names is not listed.
- **Staged outside the app:** raw content that `git add` staged without `git-lfs` is taken out of
  the index by a commit of all changes; the file itself stays.
- **A pull that changes a file with a local change** fails (`lfs-blocked`) and names it; the file
  stays as it is and nothing is pulled. Commit it with Git, then sync again.
- **A pull that changes a file without a local change** can leave the pointer text in the folder,
  since no filter runs: `git lfs pull` brings the content. That holds too for a file that has its
  content and no change, when the index does not know it as such (e.g. a copied vault).
- **Undo of a rename or move** of a downloaded file does not move the content back: the operation
  committed only the removal of the old path, so Undo writes the pointer text there and the content
  stays at the new path, as a file that is left out. Move it back by hand, or delete it and run
  `git lfs pull`.
- **Discard and restore** refuse an LFS file (`lfs-file`); use Git.
- **The finish of a review** writes an accepted LFS note to the folder, leaves it out of the commit
  and names it in the result. When every accepted note is such a file, it makes no commit.
- The other writers keep to the same rule: the first commit of a new vault, the input commit of a
  script run, and MCP writes to a branch (refused).
- The repair of an interrupted sync moves changed LFS files to `.git/nixe-lfs-aside/` while it
  aborts the rebase and puts them back, also when the repair fails; the next sync puts back what a
  cut-off repair left there. A file that was written again since is not overwritten: it stays, and
  the older version lands beside it as a conflict copy, which is left out like any LFS file. When
  the attributes do not cover the copy's name, the older version stays in that folder and the sync
  fails (`repair-failed`) until it is moved out.

## `.gitignore` block

Copy this block to the `.gitignore` of the vault.

```gitignore
# Nixe
.nixe/local/
.*.nixe-tmp
.trash/

# Sync tools and the OS
.DS_Store
.stfolder/
.stversions/

# Obsidian and the agent: state of one machine
.obsidian/workspace*.json
.claude/settings.local.json
```

A vault created by **New vault** gets this block and a first commit from Nixe
([frontend/new-vault.md](frontend/new-vault.md)); `git/init.rs` keeps a copy of the block that a test compares with
this page.

Nixe checks on open that `.nixe/local/`, `.*.nixe-tmp` and `.trash/` are ignored and offers to add
the missing ones under `# Nixe` (**Add to .gitignore** in the Git view). It never removes or
reorders lines.

## Attachments and the size of the repository

Attachments go through the inbox, where photos and scans are converted to a small size before they
are committed. Large originals stay outside the vault; Git keeps every version of a file forever, so
a big file in the history cannot be taken back out by deleting it.

On the desktop a photo or a scanned PDF that is pasted or dropped into the folder of the role
`inbox` is written as a small JPEG (longest side 2000 px; a scan as one JPEG per page at about
150 dpi); a PDF with a text layer and a photo that is already small stay as they are. A dropped
file is a copy, so its full-size original stays where it was; a pasted image has no source, so only
its small copy remains. The setting **Shrink photos and scans in the inbox** on the Vault page
(`inbox.convert` in `.nixe/config.json`, default on) switches it off for the vault.

The Git view shows a hint when the `.git` directory passes the size limit (setting **Warn when the
repository exceeds (MB)** in the sync settings, default 500 MB) and lists the five largest
attachments of the working tree. The hint is read only, the size is checked at most every five
minutes. `nixe check` lists attachments above 5 MB ([cli](cli.md)). Neither the hint nor the report
changes or removes a file; removing files or rewriting history is out of scope.

## The first push

A vault from **New vault** is on the branch `main` and has `origin` but no upstream yet; one made
with `git init` and `git remote add` is in the same state. The sync (`gitsync::sync_vault`) handles it
without a manual `git push -u`:

- It fetches the branch and takes its tip from the refs the remote advertises. A remote without the
  branch (a new, empty repository) is not an error: nothing is pulled.
- It pushes when the remote has no branch of that name or its tip is not the local HEAD, not by
  the ahead count, which needs an upstream. So the first sync pushes, and later syncs push new
  local commits.
- A remote that already has the branch with other history is pulled first: the local commits are
  rebased onto it (conflicts keep both versions as usual), then pushed. A local commit whose
  change the remote already has (the same edit made on two devices) is skipped, as `git rebase`
  does: no empty commit, and the sync goes on.
- After the sync, a branch without an upstream gets `origin/<branch>` as its upstream, as
  `git push -u` would set it; from then on the Git view counts ahead and behind.

## Changes saved during a sync

The sync commits the open changes first, then fetches. A note saved after that commit (autosave, an
MCP write, a script, the CLI) is never reset by the pull (#1589, #1830). The pull
(`gitsync::pull_rebase_keeping_both`) touches the working tree only with one safe checkout, and
moves the branch only afterwards:

- When the remote is only ahead, it checks out the remote's tree, like `git merge --ff-only`.
- When both sides have commits, it first commits what was saved since (`vault backup:
  <timestamp>`), then replays the local commits on the remote's **in memory**: the working tree
  and the branch stay as they are, a conflict keeps both versions in the replayed commit, and no
  rebase is left to abort. Then it checks out the result.
- A file changed since the last commit that the checkout does not change stays as it is and
  uncommitted; the next sync commits it.
- When the checkout would change such a file, it writes nothing. The sync commits the open changes
  and starts the pull over, so a note both sides changed keeps both versions as a conflict copy.
  After 5 attempts it fails with "notes kept changing while the sync pulled; they are all kept,
  sync again". Nothing is lost, and the next sync tries again.
- A checkout that fails while writing (a locked file, no permission) is undone: the files it
  already wrote get their old version back, HEAD stays where it was, and the sync fails with the
  error. The same happens when the branch then cannot move (a locked ref). The next sync starts
  from the same state, so it never commits the half-old tree as a revert of the remote's edits.

## Undo of a structural operation

Undo (`git::undo_operation`) takes the last rename, move, delete or other operation back as a new
commit. It first commits the open changes (`checkpoint before undo`), and it refuses an undo that
conflicts with later changes before it commits anything. A note saved while Undo runs (autosave,
an MCP write, a script, the CLI) is never reset (#1838). Like the pull above, Undo writes the
undo commit without moving the branch, brings it to the working tree with one safe checkout and
moves the branch only afterwards:

- A saved note that the operation did not change keeps its text and stays uncommitted.
- When the checkout would change a saved note, it writes nothing. Undo commits the save with a new
  checkpoint and starts over, so a change that can be joined with the undo is kept in the result. A
  change that cannot be joined refuses the Undo ("later changes conflict with it"). After 5
  attempts it fails with "its notes kept changing, nothing was changed, try again".
- A failed Undo, also one whose checkout fails while writing or whose branch cannot move, leaves
  `HEAD` and the index as before. Its checkpoints are taken back, so what they held is open again,
  and the files the checkout wrote get their old version back.
- A commit made outside the app meanwhile (Git CLI, a script) stays: Undo starts over on top of
  it. When such an Undo fails, `HEAD` and the index stay as they are, checkpoints included.

### When Undo is offered

The toast after an operation offers only the commit that this operation made: the command returns
it, and the toast names and undoes exactly that one. **No Undo is offered** when the operation made
no commit:

- the vault is no Git repository;
- nothing that Git tracks changed, as after a rename, move or delete of a file that Git ignores
  (a rename that also rewrites links in tracked notes does commit them, and is offered);
- the commit failed (it is logged).

The last operation before stays recorded. A move of several entries offers the last commit it made.
When another operation was recorded before the user clicks **Undo**, nothing is undone and the
toast says that it is no longer the last operation (`not-last-operation`; a sync that rebased the
commit does not count, it is matched by its `Nixe-Operation-Id`). The command "Undo the last vault
operation" takes back the last recorded one, whichever it is.

## Hosts that may receive the token

Only a plain `https://` URL of an allowed host gets the token (`gitprovider/hosts.rs`,
`Hosts::is_allowed_https`): github.com and the GitHub Enterprise host of the settings. The sync, the
clone, the delete of a review branch on the remote, a
[profile repository](backend/vault-profiles.md#profiles-from-a-git-repository-1246) and the sign-in
get these hosts as a value, and no check reads global state. libgit2 asks for the token during the
transfer; that request is checked against the same hosts (`gitsync::Auth`).

- A change of the setting (`git_set_hosts`) takes effect for the next operation, without a restart.
- A running operation keeps the hosts it started with.
- Code without a running app uses the default: github.com only.

## A token the server rejects

When the server answers the stored token with 401 (libgit2 asks for the credentials a second time),
`gitsync::with_auth` deletes the token of that host and the operation ends with `auth-failed:<host>`
([#1492](https://github.com/GravionLabs/nixe/issues/1492)). The next sync then asks for a sign-in
instead of failing the same way; the frontend reads the token state again, so the settings show no
stored token. The log says `the server rejected the stored token of <host> (HTTP 401)` and whether the
delete worked; the token itself is never logged.

GitHub revokes a token of the OAuth app of Nixe when its user revokes it under *Settings >
Applications*, and the oldest one when a user holds more than 10 tokens of the same app and scope:
each sign-in, on any device, issues a new token. A sign-in stores the token and reads it back; a token
that cannot be read back fails the sign-in (`the token for <host> was not stored`).

## A server that does not answer

A server can accept the connection and then stay silent (network change, standby, captive portal).
Clone, fetch and push give up then (`libgit2_options::set_network_timeouts`, set once when the app or the
command line starts):

| Limit | Value |
|---|---|
| Connect | 15 s |
| No data received or sent | 60 s |

The second limit counts the silence, not the whole transfer: a slow transfer that still makes
progress is not cut off. The operation ends with the error code `network`: the app shows "The
server could not be reached". The vault lock is free at once; what
the sync committed stays, and the next sync sends it.

**Windows** differs, because libgit2 uses the HTTP client of Windows there (WinHTTP), which does not
read these limits. A connection takes up to 60 s, a server that sends no answer is given up after
about 90 s (the default of WinHTTP, also `network`), and a transfer that stops in the middle of an
answer is not limited: restart the app then.

## A proxy

Clone, fetch, push and the fetch of a [profile repository](backend/vault-profiles.md#profiles-from-a-git-repository-1246)
go through a proxy without a setting in Nixe (`gitsync::proxy`, libgit2's automatic proxy). The first of
these that is set counts, and an empty value means no proxy:

1. `remote.<name>.proxy` of the repository.
2. `http.<url>.proxy`, from the whole URL of the remote up to its host.
3. `http.proxy` (`git config --global http.proxy http://proxy.example:8080`).
4. The environment variable `https_proxy` or `HTTPS_PROXY`, unless `no_proxy` / `NO_PROXY` names
   the host (a comma-separated list of hosts and `.domain` entries, or `*`).

A proxy that refuses the connection, answers it with an error or asks for a login ends the
operation with the error code `proxy-failed` (param `proxy`: its address without a login). WinHTTP
(Windows) reports a tunnel the proxy refused like an answer of the server, for example status 403;
Nixe then asks the proxy for the tunnel once more to tell which of the two it was.

**The sign-in** with the device flow (`gitprovider/device.rs`) and the redirect check of a profile
repository use `ureq`: they take the same proxy, and where Git has none, `ureq` reads `ALL_PROXY`,
`HTTPS_PROXY` and `HTTP_PROXY` itself. A proxy that fails a sign-in shows as `network`.

**Not supported:**

- A proxy that needs a login.
- The proxy of the system settings (macOS, GNOME, *Windows Settings*) and a PAC file. On Windows,
  where Git goes through WinHTTP, the machine-wide proxy of `netsh winhttp` still applies when
  nothing above is set, and a failure of it shows as `network`.
- A SOCKS proxy.
- An app started from the Dock, the Start menu or a launcher does not see variables that only a
  shell sets: use `git config --global http.proxy` then. iOS and Android have neither.

## A push the server refuses

The server can refuse one ref of a push while the connection succeeds: a protected branch, a file
over GitHub's 100 MB limit, a pre-receive hook. libgit2 reports that only per ref
(`push_update_reference`), so `gitsync::push_refspecs` checks it and fails the push with
`push-rejected:<ref>: <server message>`. The sync then ends with the error code `push-rejected`
(params `ref` and `message`; the message names the ref and the server's reason) instead of
"synced". Nothing is rolled back or retried: the local commits stay, the remote-tracking ref stays
where it was, and the next sync tries the push again. The delete of a review branch on the remote
(`review_finish` with *delete branch*) uses the same check: a refused delete keeps the remote branch
and its tracking ref and shows as the warning of the review.

## An interrupted sync

A sync killed in the middle (iOS suspends the app, the process is killed) can leave the repository
in the middle of its rebase, with HEAD detached. The next sync repairs that first (`gitsync::repair`,
#1591), then runs as usual:

- **Unfinished rebase.** The rebase is aborted: the branch is checked out at its own commits again
  and the replayed copies are dropped (the pull replays them anew). What came after the rebase's
  last commit is kept: notes written in the working tree after the interruption and commits made on
  the detached HEAD (by a sync of an older version) are committed (`vault backup: <timestamp>`) and
  replayed onto the branch; a note the branch changed too keeps both versions as a conflict copy. A
  rebase step that was applied but not committed is no change of the user and is dropped with the
  rebase; its commit is still on the branch. Only an older version or the Git CLI leaves such a
  rebase: the pull replays in memory.
- **Detached HEAD.** The open changes are committed on the detached HEAD, then the local branch it
  continues (whose tip it is or descends from) is moved to it and checked out. Several such
  branches: the nearest one, else the one with an upstream. A HEAD that continues no branch, or
  several equally, is not guessed at: the sync fails with
  `repair-failed: <reason>` (error code `repair-failed`, param `reason`) and changes nothing.
- The result of the sync tells what was repaired (`SyncReport.repaired`: `interrupted-rebase`,
  `detached-head`), e.g. "Synced (received, sent); repaired first: the interrupted last sync was
  cleaned up".
- Other unfinished states (a merge, a cherry-pick, a revert) are not repaired, see
  [An unfinished merge](#an-unfinished-merge-cherry-pick-or-revert). A rebase libgit2 cannot open
  (one of the Git CLI) fails the sync with `repair-failed`.

## An unfinished merge, cherry-pick or revert

A `git pull`, `merge`, `cherry-pick` or `revert` in a terminal can stop with a conflict. Nixe does
not resolve it, and it does not commit or sync until it is finished or aborted there (`git merge
--continue` or `--abort`, and the same for the other two): a commit of Nixe would end it as an
ordinary commit, with the conflict markers in the notes (#1849).

- Every writer that commits on the branch asks first (`git::ensure_finished`): the sync, **Save**,
  the checkpoint before a rename, move, delete or replacement (so the operation itself is refused
  too), Undo, discard, restore and the finish of a review. It changes nothing and fails with the
  error code `unfinished-merge`; the app says to finish or abort it in the terminal.
- It also counts as unfinished when all conflicts are resolved and only the commit is missing, and
  between two steps of a cherry-pick or revert of several commits (`.git/sequencer/todo`).
- The automatic sync shows the message once and does not repeat it at the next interval.
- The Git view lists the conflicted notes (`git_vault_status`, kind `conflicted`) with a conflict
  mark and offers no **Discard changes** for them.
- A conflict without such an operation (after `git stash pop`) is listed the same way, but does not
  stop a commit or sync.

## The vault lock

Every path of the Rust core that writes to the Git repository of a vault takes the lock of that
vault (`git::lock`, one per vault root, #1588): the sync (`gitsync::sync_vault`, the checkout of a
fast-forward included), the commits (`git::vault_commit`, `vault_commit_paths`), the structural
operations (`git::checkpoint`, `commit_operation*`, `vault::ops::commit_around` with the operation
between its two commits, `vault::replace::apply_with_checkpoint`), Undo (`undo_operation`) and the
discard and restore of a note. So a sync never runs while another writer changes the working tree
or the index; a second writer waits.

Every writer that takes the lock:

| Writer | Where | Takes it for |
|---|---|---|
| Sync | `gitsync::sync_vault` | the whole sync, the checkout of a fast-forward included |
| Commits | `git::vault_commit`, `git::vault_commit_paths` | the commit |
| Structural operations | `git::checkpoint`, `git::commit_operation*`, `vault::ops::commit_around`, `vault::replace::apply_with_checkpoint` | the commits and the operation between them |
| Undo | `git::undo_operation` | the whole Undo |
| Discard and restore | `git::discard_note`, `git::restore_note` | the whole call |
| Review finish | `review::review_finish` | the whole finish: the writes, the commit and the deletion of the branch (#1658) |
| MCP branch writes | `mcp_write::branch::BranchTarget::create`, `replace` (`nixe mcp --review-branch`) | the read of the tip and the commit onto the branch (#1658) |
| Folder triggers | `scripts::trigger::run_triggered` | the branch from `HEAD` with the input commit, then the commit of the changed notes; the script runs between them without the lock, so a long run never holds up a sync (#1658) |
| Stale trigger worktrees | `scripts::trigger` at vault open | their removal; it does not wait: a busy vault leaves them for the next open |

- The lock is reentrant per thread: the writers call each other (`undo_operation` takes a
  `checkpoint`), and the inner call does not wait.
- A writer waits at most 30 s (`git::lock::TIMEOUT`), then fails with
  `vault-busy: another Git action of the vault is still running, try again` and changes nothing.
  The command ends with the error code `vault-busy`; the app shows "Another Git action of the vault
  is still running. Try again in a moment."
- Every command that reaches a writer runs on the blocking pool (`async` with
  `command_error::blocking`), so a wait never freezes the UI: the Git commands, and the vault
  operations around `commit_around` (`rename_path`, `trash_path`, `extract_text`, `merge_note`,
  `rename_role_folder`, `rename_tag`, `move_links_batch`, `trash_links_batch`, `restore_links_batch`,
  `dissolve_collection`). A synchronous `#[tauri::command] fn` runs on the main thread; the test
  `no_command_waits_for_the_vault_lock_on_the_main_thread` (`commands/main_thread.rs`) fails when
  one calls a writer.
- File saves of the editor do not take the lock.
- The lock serialises the threads of the app only, not the CLI and the app at the same time. The
  MCP server (`nixe mcp`) is a process of its own: its branch writes serialise among themselves;
  against the app the compare-and-swap of the branch ref still guards them, and they never touch
  the working tree or the index.
- A triggered run the lock refuses ends `refused` with the busy error and is offered again; a run
  whose commit of the notes the lock refuses ends `failed` with it, and its worktree and branch are
  removed all the same (no sync touches them).

## Certificates on Android

On Android, Git over HTTPS verifies against a bundle of the system CAs that the app builds at every start; the limits are in [android.md](android.md#limits-against-the-desktop-app).

## Sync on iOS

iOS sends no window focus and no close request, so `AutoSyncService` (`core/git/auto-sync.service.ts`) follows the app instead (the [automatic sync](backend/tauri-commands.md#automatic-sync) settings apply as on the desktop):

| Moment | Setting (with `autoSync`) | What happens |
|---|---|---|
| A vault opens, or `document.visibilityState` becomes `visible` | `autoSyncOnFocus` | A sync is requested; it starts after 5 s without input. |
| `document.visibilityState` becomes `hidden` | `autoSyncOnQuit` for the sync; none for the save | The open notes are always saved, also with these settings off or without Git: a phone may end a background app without a close event. Then one sync starts at once. A note that cannot be saved (failed write, open conflict) starts none. |

- At most one sync runs. What is asked for during a running sync runs after it.
- iOS gives a background app little time and may suspend it in the middle of a sync; no extra background time is asked for. The sync of the next open takes it up: it first repairs a rebase or a detached HEAD the interrupted sync left ([An interrupted sync](#an-interrupted-sync)).
- There is no status bar on iOS; the sync icon of the top bar and its sheet show the state ([ios.md](ios.md#sync)), and the drawer has the *Sync* button with the result of the last sync.
- A conflict shows as on the desktop. It can also be settled in the sync sheet, without opening the file: *Keep this version* keeps the original and moves the copy to `.trash/`, *Keep the other version* replaces the original with the copy first. This is the only way for a file that no tab shows, such as `.nixe/config.json` ([ios.md](ios.md#sync)).
