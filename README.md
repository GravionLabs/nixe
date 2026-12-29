# Nixe

A vault app for Markdown notes on macOS, Windows, Linux, Android and the iPhone, built with [Tauri 2](https://tauri.app) and Angular. Nixe works on the same plain `.md` files as Obsidian, so both apps can use one vault, and syncs it with Git.

![The Nixe window: the file tree, a note in live preview and the panels of the open note](site/public/screenshots/editor-light.png)

**User guide: <https://gravionlabs.github.io/nixe/guide/>** · [Download](https://gravionlabs.github.io/nixe/download) · [Roadmap](docs/roadmap.md)

Nixe writes only the notes you edit, its vault layout in `.nixe/` and the Git metadata; it never writes `.obsidian/`. Its index and caches live in the app data directory, never in the vault.

## Features

| Area | What it does | Read more |
|---|---|---|
| Editor | Live preview, source and reading mode; `[[wikilinks]]`, embeds, callouts, tables, properties, templates, Mermaid and LaTeX | [Guide](https://gravionlabs.github.io/nixe/guide/editor), [docs/frontend/editor.md](docs/frontend/editor.md) |
| Vault | Several folders in one workspace, profiles for a new vault (also for school and teachers), daily notes, quick capture | [docs/workspaces.md](docs/workspaces.md), [docs/vault-profiles.md](docs/vault-profiles.md), [docs/capture.md](docs/capture.md) |
| Git sync | Clone, pull with rebase, auto-commit and push; conflict copies, the history of a note, AI changes as a review | [docs/vault-git.md](docs/vault-git.md), [docs/ai-review.md](docs/ai-review.md) |
| Search and graph | Full-text search, backlinks, saved searches, the graph in 2D and 3D, mind maps | [docs/frontend/graph.md](docs/frontend/graph.md), [docs/mind-map.md](docs/mind-map.md) |
| Links | A bookmark library in the vault: collections, a dashboard, saved pages | [docs/links.md](docs/links.md) |
| Reading | EPUB and PDF reader; highlights become quotes in a note | [docs/frontend/epub.md](docs/frontend/epub.md), [docs/frontend/pdf.md](docs/frontend/pdf.md), [docs/highlights.md](docs/highlights.md) |
| Bases | Tables, cards and lists of your notes, compatible with Obsidian's Bases | [docs/bases.md](docs/bases.md) |
| Tasks | The open tasks of all notes in one view | [docs/tasks.md](docs/tasks.md) |
| Tags | All tags as a tree; a click shows the notes of a tag | [docs/tags.md](docs/tags.md) |
| Agents | A terminal in the vault, agent scripts, skills | [docs/frontend/terminal.md](docs/frontend/terminal.md), [docs/agent-scripts.md](docs/agent-scripts.md), [docs/vault-skills.md](docs/vault-skills.md) |
| CLI and MCP | `nixe` on the command line, a read-only MCP server for agents | [docs/cli.md](docs/cli.md), [docs/mcp.md](docs/mcp.md) |
| Export | PDF and HTML | [docs/export.md](docs/export.md) |
| Android | Read, edit, search and sync a vault; photos into the inbox; save links, text and images from the share sheet. A signed APK for arm64, Android 10 or later | [Guide](https://gravionlabs.github.io/nixe/guide/android), [docs/android.md](docs/android.md) |
| iPhone | Read, edit, search and sync a vault; photos into the inbox; save links from the share sheet. In testing through TestFlight | [Guide](https://gravionlabs.github.io/nixe/guide/iphone), [docs/ios.md](docs/ios.md) |
| Look | Light and dark, themes, English and German | [docs/theming.md](docs/theming.md), [docs/frontend/i18n.md](docs/frontend/i18n.md) |

The keyboard shortcuts are in the [guide](https://gravionlabs.github.io/nixe/guide/shortcuts).

## Updates

On macOS, Windows and Linux, Nixe updates itself from the latest GitHub release, only when you ask: *Nixe → Check for Updates…* (macOS), *Help → Check for Updates…* or the update item in the status bar. See [docs/updater.md](docs/updater.md). On Android, [install the APK of the newer release](docs/android.md#update) over the app.

## Verify the download

Each release has a `SHA256SUMS` file next to the installers. Download it into the same folder as the installer, then compare:

```bash
# macOS
shasum -a 256 -c SHA256SUMS --ignore-missing
# Linux
sha256sum -c SHA256SUMS --ignore-missing
```

```powershell
# Windows: compare with the line for your installer in SHA256SUMS
Get-FileHash .\Nixe_<version>_x64-setup.exe -Algorithm SHA256
```

`--ignore-missing` skips the installers for other platforms that you did not download. For the Android APK, also [check its signing certificate](docs/android.md#verify-the-apk).

## Development

Prerequisites:

- Node from `.nvmrc` (`nvm use`) and pnpm from `packageManager` in `package.json` (`corepack enable`)
- Rust from `rust-toolchain.toml`; `rustup` installs it on the first build
- the Tauri prerequisites of your platform, see <https://tauri.app/start/prerequisites/>. On Linux, e.g. `libwebkit2gtk-4.1-dev`
- for the iPhone: Xcode and the steps in [docs/ios.md](docs/ios.md#setup)
- for Android: the steps in [docs/android.md](docs/android.md#setup)

```bash
pnpm install --frozen-lockfile
pnpm tauri dev                                       # start the app
pnpm tauri dev -- -- -- "$PWD/fixtures"              # start with a folder (or file)
pnpm test                                            # frontend tests
cargo test --manifest-path src-tauri/Cargo.toml      # Rust tests
pnpm tauri build                                     # installer for the current platform
```

The checks of a pull request are the jobs of [ci.yml](.github/workflows/ci.yml); the commands to run on your machine are in [AGENTS.md](AGENTS.md#checks). The architecture and the map of the docs are in [docs/README.md](docs/README.md); releases are described in [docs/releasing.md](docs/releasing.md).

## License

Licensed under either of [Apache License, Version 2.0](LICENSE-APACHE) or [MIT license](LICENSE-MIT) at your option.

Unless you explicitly state otherwise, any contribution intentionally submitted for inclusion in this project, as defined in the Apache-2.0 license, is dual licensed as above, without any additional terms or conditions.
