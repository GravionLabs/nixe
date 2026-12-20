# Architecture

Nixe follows the standard Tauri split: a **frontend process** (Angular, running in the
OS-native WebView — WKWebView on macOS, WebView2 on Windows, WebKitGTK on Linux) and a
**core process** (the compiled Rust binary, `src-tauri/`) that owns the OS integration.
The two only talk through Tauri's IPC bridge: `invoke()` calls from the frontend to
`#[tauri::command]` functions, and events emitted in either direction.

```mermaid
flowchart TB
    subgraph Frontend["Frontend process — Angular (src/)"]
        direction LR
        Toolbar --> DocumentService
        Sidebar --> WorkspaceService
        Viewer --> DocumentService
    end

    subgraph Bridge["Tauri IPC"]
        Invoke["invoke(cmd, args)"]
        Events["emit / listen"]
    end

    subgraph Core["Core process — Rust (src-tauri/)"]
        direction LR
        Commands["#[tauri::command] fns\n(commands/)"]
        Menu["Native menu\n(menu.rs)"]
        Tree["Directory listing\n(tree.rs)"]
        Watcher["watcher.rs (notify)"]
    end

    DocumentService --> Invoke
    WorkspaceService --> Invoke
    Invoke --> Commands
    Commands --> Tree
    Commands --> Watcher
    Menu -- "menu event" --> Events
    Watcher -- "file-changed event" --> Events
    Events --> DocumentService
```

## Why a Rust core at all

Everything that isn't pure presentation lives on the Rust side, mainly because the
WebView has no direct filesystem access:

- reading/watching files (`read_text_file`, `watch_file`)
- listing directories for the sidebar, `.order`-aware and without the files hidden by name (`list_dir`, see `tree.rs`)
- finding the Azure DevOps wiki root for `/absolute` link resolution (`find_wiki_root`)
- the native menu (`menu.rs`) and OS file-association / CLI / single-instance handling

The frontend is intentionally "dumb" about the OS: `src/app/core/file/backend-*.ts` (by topic; `backend.ts`
re-exports them) are a thin typed wrapper around `invoke()`, and everything above it works with plain strings
and signals.

## Vault app: Rust core and two parsers

[ADR 0003](adr/0003-nixe-becomes-a-vault-app-with-editing-and-git-sync.md) makes the Rust core
the home of everything about the vault; the frontends stay thin (see
[roadmap](roadmap.md)):

- **Vault:** scan of the opened folder (`.obsidian/` marks the root), reading and writing notes.
  Writes go to the notes the user edits, through a temporary file and a rename. File names are
  relative to the vault and may not leave it.
- **Index:** wikilinks, backlinks, tags, headings, frontmatter properties (with their types) and
  full-text search.
- **Git:** `git2` (libgit2) over HTTPS with a token: clone, pull with rebase, auto-commit, push.
  On a conflict the remote version stays in the note and the local version is written next to
  it as a conflict copy ([ADR 0004](adr/0004-tauri-on-ios-go-git2-for-git-sync-native-swift-only-for-file-access-outside-the-sandbox.md)).
  The token is kept in the OS keychain; on Android it is a file in the app's private storage,
  encrypted with a key of the Android Keystore ([ADR 0022](adr/0022-the-git-token-on-android.md)). It gets there in one of three ways:
  - **`gh`:** the sign-in uses the GitHub CLI first when it is installed; it takes the token of a
    signed-in `gh` over or runs its web login.
  - **OAuth device flow** (`gitprovider/device.rs`): used where `gh` is missing, and always on iOS and Android.
    Nixe shows a one-time code, opens the page of the host for it in the browser and polls for the
    token (scope `repo`). On github.com it uses the OAuth app of Nixe, whose public client id is a
    constant. A GitHub Enterprise Server needs an OAuth app of its own with the device flow enabled;
    its client id is the setting *GitHub Enterprise client ID* (`gitEnterpriseClientId`) below the
    Enterprise host. The server must have a publicly trusted certificate.
  - **A personal access token** the user enters: the fallback of both, for example for an
    Enterprise host without a client id.

  A sign-in calls only github.com and the configured Enterprise host. The token never reaches the
  webview, the log or the settings.
- **Terminal and agent panel:** an opt-in PTY terminal at the bottom, desktop only
  ([ADR 0006](adr/0006-terminal-and-agent-panel.md)).

```mermaid
flowchart LR
    Vault[("Vault folder\n.md notes")] --> RustParser["Rust parser\n(metadata for the index)"]
    Vault --> TsParser["TypeScript Markdown core\n(rendering)"]
    RustParser --> Index[("Index and caches\napp data dir")]
    Fixture[("fixtures/vault/")] -. "tests" .-> RustParser
    Fixture -. "tests" .-> TsParser
    Core["Rust core"] --> Git["git2"] --> Remote[("GitHub")]
    Vault --- Git
```

### Two parsers, one fixture vault

The TypeScript Markdown core (markdown-it plugins) renders notes and keeps its own grammar. The
Rust core extracts links, embeds, tags, headings and frontmatter for the index, so a SwiftUI
frontend could use the core without the WebView. Both parsers are tested against the same
fixture vault under `fixtures/vault/`, so they cannot drift apart unnoticed. Each note there has an
expected-metadata file in `fixtures/vault/.meta/<path>.json`; `vault::meta` (Rust) and
`meta-fixture.spec.ts` (Vitest) both check their parser against it. Regenerate the files after an
intended grammar change with `NIXE_UPDATE_FIXTURES=1 cargo test vault::meta` and review the diff.

### What Nixe writes, and where

| What | Where |
|---|---|
| Notes the user edits | the vault |
| Git metadata and conflict copies | the vault (`.git/`, next to the note) |
| Index, search data and other caches | app data directory, rebuilt on open, never in the vault |
| Git token | OS keychain; on Android an encrypted file in the app's private storage (see [Cross-cutting concerns](#cross-cutting-concerns)) |
| `.nixe/` | the vault layout (`config.json`, `bookmarks.json`, `searches.json`, `workspace.json`) in the vault; `.nixe/local/` is never committed ([ADR 0007](adr/0007-vault-configuration-in-nixe.md)) |
| `.obsidian/` | never written; read only to detect the vault root and by the one-time import into `.nixe/` (the fallback ended with #1674, [ADR 0007](adr/0007-vault-configuration-in-nixe.md)) |

## Startup sequence

A file can reach the app three ways: a CLI argument, double-clicking a file associated
with Nixe, or dropping a file/folder onto a already-running instance (forwarded through
`tauri-plugin-single-instance`). All three converge on the same `AppState.pending_file`
slot, which the frontend drains once on startup.

```mermaid
sequenceDiagram
    participant OS
    participant Core as Rust core (AppState)
    participant App as AppComponent
    participant Doc as DocumentService
    participant WS as WorkspaceService

    OS->>Core: CLI arg / file-association / second instance
    Core->>Core: queue_file() → pending_file + "open-file-requested"
    App->>Core: invoke(take_pending_file)
    alt a path was queued
        Core-->>App: path
        App->>App: openPath(path)
        alt path is a directory
            App->>WS: openFolder(path)
        else path is a file
            App->>Doc: open(path)
        end
    else nothing queued
        App->>App: read Settings.lastFolder
        App->>WS: openFolder(lastFolder)
    end
```

## Cross-cutting concerns

- **Paths** are always normalized to forward slashes at the Rust/JS boundary
  (`path_to_string` in Rust, `toSlashes` in `core/markdown/paths.ts`) so the frontend
  never has to branch on platform.
- **Security**: rendered Markdown is sanitized with DOMPurify before it touches the
  DOM (see [frontend/markdown-pipeline.md](frontend/markdown-pipeline.md)), and the
  CSP in `tauri.conf.json` restricts script/style/connect sources.
- **Git token**: one entry per remote host, service `dev.nixe.app.git`, never on disk in plain text,
  in
  a log or an error text (`credentials.rs`, `PLATFORM_STORE`). macOS, Windows and Linux use the crate
  `keyring` (macOS Keychain, Credential Manager, Secret Service). iOS uses `security-framework`
  (`credentials/app_group.rs`): the item is in the access group `group.dev.nixe.app`, the app group of
  app and share extension, with `kSecAttrAccessibleAfterFirstUnlock`, so an update of the app, which
  can change the default access group, and a locked device keep the sign-in. A read that finds no
  item there takes the one of an earlier build (same service, no access group) and moves it: the
  old item is deleted and the token added under the new attributes, or put back when the add fails
  ([#1457](https://github.com/GravionLabs/nixe/issues/1457)). Android uses the app-internal Tauri
  plugin `TokenStorePlugin` (`credentials/android.rs` and Kotlin in `gen/android`): files in the app's
  private storage, encrypted with a key of the Android Keystore ([android.md](android.md#sign-in-and-token)).
  Any other system has no token store (`UnavailableStore`).
- **This very folder** is a plain (non-ADO) nested folder — no `.order` files — so
  opening it exercises the "regular folder" code path in `tree.rs` / `tree-model.ts`,
  complementing `fixtures/wiki`, which exercises the ADO-wiki path.
