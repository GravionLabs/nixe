# Roadmap: Nixe as a vault app

Status: 2026-12-20. Epic: [#44](https://github.com/GravionLabs/nixe/issues/44).
Decisions: [ADR 0003](adr/0003-nixe-becomes-a-vault-app-with-editing-and-git-sync.md) (vault app,
supersedes [ADR 0002](adr/0002-nixe-stays-a-lean-markdown-viewer-no-obsidian-rewrite.md)) and
[ADR 0004](adr/0004-tauri-on-ios-go-git2-for-git-sync-native-swift-only-for-file-access-outside-the-sandbox.md)
(Tauri on iOS: go), and [ADR 0021](adr/0021-a-mobile-shell-of-its-own-for-the-iphone-and-the-ipad.md)
(the mobile shell of the iPhone and the iPad).

## Goal

Nixe grows from a Markdown viewer into a vault app that edits and syncs, on desktop, iOS and
Android. It works on the same plain `.md` files and folder layout as Obsidian, so both apps can use
one vault.

## Principles

- **Same format as Obsidian.** Notes are plain `.md` files and `.obsidian/` is never written; the layout of the vault lives in `.nixe/` ([ADR 0007](adr/0007-vault-configuration-in-nixe.md)).
- **One Rust core, thin frontends.** Vault scan, index, search and Git sync live in `src-tauri/`.
- **Two parsers, one fixture vault.** The TypeScript Markdown core renders; the Rust core
  extracts metadata for the index. Both are tested against `fixtures/vault/`.
- **Lazy loading.** Startup stays fast: the editor and the index load on demand.

## Milestones

A milestone is a release. The open milestone with the lowest number is the current one; a sub-number (`M006.2`) sorts between `M006` and `M007`. This table follows GitHub: it changes when a milestone is created, renumbered or closed.

### Shipped

| Milestone | Version | Content | Features |
|---|---|---|---|
| M000 | 1.0.0 | iOS spike (gate): open a vault, edit, sync on a real iPhone. Result: go (ADR 0004) | #49, #10 |
| M001 | 1.0.0 | Vault viewer: Obsidian rendering and the vault index in the Rust core | #11, #12, #50 |
| M002 | 1.0.5 | Vault editor, first slice | #13 |
| M001.1 | 1.1.0 | Vault editor: CodeMirror 6, source mode with styled Markdown | #51 |
| M001.2 | 1.2.0 | CLI, MCP and vault health | #87, #88 |
| M003 | 1.3.0 | Git sync: clone, pull with rebase, auto-commit, push, conflict copies | #14, #52 |
| M004 | 1.3.0 | Daily use: templates, daily notes, attachments, editable properties, tabs, settings | #15, #53 |
| M003.2 | 1.4.0 | Desktop shell on helix ([ADR 0005](adr/0005-nixe-ui-on-helix.md)) | #197 |
| M003.1 | 1.5.0 | Git history per note, AI changes as review ([ai-review.md](ai-review.md)) | #89, #90 |
| M003.3 | 1.5.0 | Helix shell polish | |
| M004.1 | 1.6.0 | Editor and workspace comforts | #91 |
| M004.2 | 1.7.0 | Workspaces of several folders, quick capture, export | #92, #93, #94, #229 |
| M004.3 | 1.9.0 | Git view and history for users without Git knowledge, terminal and agent panel | #291, #313, #314 |
| M005 | 1.9.0 | Live preview | #55 |
| M005.1 | 1.10.0 | Live preview polish: tables and frontmatter, text size, folded properties, view modes, table editing | #373 |
| M005.2 | 1.10.2 | Browser build with a fake backend, e2e tests and screenshots ([frontend/demo.md](frontend/demo.md)) | #399 |
| M005.3 | 1.11.0 | Fixes and preview tabs | #415, #428 |
| M005.6 | 1.11.1 | Angular 22.3 and fixes | |
| M005.4 | 1.12.0 | Log ([backend/logging.md](backend/logging.md)) | #409 |
| M005.5 | 1.13.0 | Vault conventions: `.nixe/`, what goes into Git ([ADR 0007](adr/0007-vault-configuration-in-nixe.md), [vault-git.md](vault-git.md)) | #435, #436, #437, #462 |
| M005.7 | 1.14.0 | EPUB reader ([ADR 0009](adr/0009-epub-reader-foliate-js-sandbox-and-storage.md), [frontend/epub.md](frontend/epub.md)) | #460 |
| M005.8 | 1.15.0 | Links: a bookmark library in the vault, stage 1 ([ADR 0010](adr/0010-links-a-bookmark-library-in-the-vault.md), [links.md](links.md)) | #479 |
| M005.9 | 1.16.0 | PDF export ([export.md](export.md)) | #598 |
| M006 | 1.17.0 | Bases ([bases.md](bases.md)) | #56 |
| M006.1 | 1.18.0 | Links view | |
| M008 | 1.18.1 | Forms and controls on the helix-ui primitives | #665 |
| M008.1 | 1.18.2 | Dialog sizes | |
| M006.2 | 1.19.0 | EPUB reader polish: theme colors, line width and columns, header and page turning, table of contents; the terminal panel | #616, #617, #618, #619, #737 |
| M014 | 1.19.0 | Settings on the helix settings view | #727 |
| M006.3 | 1.20.0 | Links as a bookmark manager like Linkwarden; fixes in the file tree and the editor | #677, #738 |
| M006.4 | 1.20.0 | Bases in the app: create, list and edit bases, every file of the vault as a row | #666 |
| M011 | 1.20.0 | Agent scripts on the open note and on new files ([ADR 0011](adr/0011-agent-scripts-in-nixe.md)), MCP write tools | #295, #750 |
| M007 | 1.23.0 | Maintenance: Node.js 26, a pinned Rust toolchain, the Windows MSI with a pre-release version | #735 |
| M010.1 | 1.23.1 | PDF files open as a tab with a reading position ([frontend/pdf.md](frontend/pdf.md)) | #752 |
| M010.2 | 1.23.1 | Highlights in books, PDFs and saved pages become quotes in a note ([highlights.md](highlights.md)) | #753 |
| M012 | 1.23.1 | Bases editor, further views and the rest of Obsidian's Bases | #640 |
| M009 | 1.24.0 | German UI through i18n, error codes from the Rust core, the native menu ([frontend/i18n.md](frontend/i18n.md)) | #315 |
| M009.1 | 1.24.1 | UI fixes | |
| M010 | 1.27.0 | iOS MVP: mobile layout, native Swift plugins, sync on open and close, the inbox, sign-in without a token, links from the share sheet ([ios.md](ios.md)) | #54, #352, #499, #591 |
| M010.3 | 1.27.0 | Usability: shortcuts and visible places for common actions, bases without YAML, links in few steps | #1003, #1004, #1005 |
| M013 | 1.27.0 | Plugin list and plugin host, shaped like Obsidian's; no plugin runs yet (M017.5, [plugins.md](plugins.md)) | #16, #57 |
| M015 | 1.27.0 | Vault skills in the app ([vault-skills.md](vault-skills.md)) | #1119, #1157 |
| M016 | 1.30.1 | Helix app frame: `@gravionlabs/helix-app` replaces `@gravionlabs/helix-desktop` | |
| M018 | 1.31.0 | The agent in the terminal: opens by default and knows the open note | #1360 |
| M020 | 1.36.0 | Docs site on Astro Starlight with the shared theme | #1425 |

M001, M001.1 and M003 together were the desktop MVP: file tree, editor, `[[wikilinks]]` with
backlinks, search and Git sync. M000 gated Git sync and iOS only; the desktop viewer, index and
editor did not wait for it.

### Current

| Milestone | Content | Features |
|---|---|---|
| M017 | Find, write and iPhone: tasks view, saved searches, the graph in 2D and 3D, mind maps, the formatting toolbox, vault configuration and own profiles in the app, the panels on helix-app, TestFlight builds for the iPhone, the mobile shell; open: photos into the inbox from the iPhone | #755, #756, #759, #761, #762, #763, #1089, #1095, #1192, #1207, #1208, #1394, #1395, #1441, #1461 |

### Planned

| Milestone | Content | Features |
|---|---|---|
| M017.1 | Release: a release is complete before it is published (Feature closed, milestone open) | #1579 |
| M017.2 | Sync: Git sync reports what reached the remote and never loses a save (Feature closed, milestone open) | #1577 |
| M017.3 | Tabs and saving: open tabs follow the files on disk (Feature closed, milestone open) | #1578 |
| M017.4 | Links and index: links resolve like in Obsidian (Feature closed, milestone open) | #1581 |
| M017.5 | Plugins run in the app ([ADR 0023](adr/0023-plugin-code-runs-from-a-custom-protocol-under-the-csp.md)) | #1582 |
| M017.6 | Phone: every view reachable and the tabs under control (Feature closed, milestone open) | #1583 |
| M017.7 | The German UI covers every view | #1584 |
| M017.8 | CI and docs: CI checks what ships; docs, site and README describe the app as it is | #1580, #1585 |
| M019 | App Store: product page texts, screenshots and header image of the iPhone app, built with the iOS 27 SDK | #1384 |

The Features and their sub-issues are on the Epic. Within a milestone a PBI starts when its
blockers are done; the PBIs of a Feature are created with the planner when its milestone comes up.

## Objectives

The open Objectives are the outcomes the next milestones are planned against. None requires another.

| Objective | Outcome |
|---|---|
| [#743](https://github.com/GravionLabs/nixe/issues/743) | Nixe on the iPhone: read, capture and sync. The vault opens with a mobile layout, syncs on open and close, saves a link from the share sheet |
| [#1480](https://github.com/GravionLabs/nixe/issues/1480) | Nixe on Android: read, capture and sync. The vault is cloned, read, edited and synced with the mobile shell, shared items land in the inbox, every release carries a signed APK ([android.md](android.md)) |

## Later or never

- **Without a milestone:** semantic search over the vault (Epic #744); the Android Features of #1480
  (#1481 the build on a real phone, #1483 the mobile shell, #1484 share and photos into the inbox;
  #1482, the signed APK at every release, is closed).
- **Not planned:** web pages as a tab (#461): links open in the system browser ([ADR 0014](adr/0014-web-pages-open-in-the-system-browser-no-web-tab.md)).
- **Later or never:** canvas, a Claude API client in the app (AI changes come through Git
  branches, #90).

## What Nixe writes

- The notes the user edits, and the Git metadata (`.git/`) of the vault.
- The vault layout in `.nixe/` ([ADR 0007](adr/0007-vault-configuration-in-nixe.md)); never `.obsidian/`. The index and caches live in the app data directory, not in the vault.
  They can be deleted and are rebuilt on open.

## Risks

- **iOS.** CodeMirror 6 keyboard and selection in the WebView, no background sync (sync runs on
  open and close; [ios.md](ios.md) describes it), a younger Tauri Mobile. ADR 0004 records the spike results; the fallback is a
  SwiftUI frontend through UniFFI on the same Rust core.
- **Android.** A younger Tauri Mobile target and WebViews that differ between devices; the Git token
  needs own Kotlin code for the Android Keystore ([ADR 0022](adr/0022-the-git-token-on-android.md));
  checks on a real phone are manual. Phones with Android 10 or newer only, installed from the APK of
  the release, not from the Play Store ([android.md](android.md)).
- **Sync conflicts.** Two devices editing one note. The remote version stays in `Note.md` and the
  local version is written next to it as a conflict copy; the sync never blocks.
- **Two parsers.** The TypeScript and the Rust parser can drift apart. Both are tested against
  `fixtures/vault/`.
- **Scope creep.** Obsidian has many syntax corners (Dataview, canvas, footnote styles). The
  fixture vault defines what is in.
- **Startup time.** The index and the editor load lazily to keep the viewer fast.
