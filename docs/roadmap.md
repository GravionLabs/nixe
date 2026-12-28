# Roadmap: Nixe as a vault app

Status: 2026-12-28. Epic: [#44](https://github.com/GravionLabs/nixe/issues/44).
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

A milestone is a release. The open milestone with the lowest number is the current one; a sub-number (`M006.2`) sorts between `M006` and `M007`. `pnpm roadmap` writes the tables between the markers from GitHub ([releasing.md](releasing.md#roadmap)); edit a milestone there, not here.

### Shipped

<!-- roadmap:shipped -->
| Milestone | Version | Content | Features |
|---|---|---|---|
| M000 – iOS spike | 1.0.0 | Go/no-go for Tauri on iOS: open a vault, edit a note in CodeMirror 6 and sync with GitHub on a real iPhone. Result in an ADR. | #10, #49 |
| M001 – Vault viewer | 1.0.0 | Nixe reads an Obsidian vault: wikilinks, embeds, callouts, properties, tags, and the index in the Rust core with backlinks, search and quick switcher. | #11, #12, #50 |
| M002 – Vault editor | 1.0.5 | Nixe writes: CodeMirror 6 editor, create/rename/delete, link rewrite, autocomplete, command palette, templates, daily notes. Daily work on a vault is possible. | #13 |
| M001.1 – Vault editor | 1.1.0 | Nixe writes: CodeMirror 6 editor with styled Markdown (stage 1), create/rename/delete, link rewrite, autocomplete, command palette. | #51 |
| M001.2 – CLI, MCP and vault health | 1.2.0 | The Rust core answers outside the window: nixe subcommands, a read-only MCP server for agents, and a vault health report. | #87, #88 |
| M003 – Git sync | 1.3.0 | Status, commit, pull with rebase, push, token in the keychain, auto-sync, conflict copies, clone. Completes the desktop MVP. | #14, #52 |
| M004 – Daily use | 1.3.0 | Desktop replaces Obsidian: templates, daily notes, attachments, editable properties, outline, vault switching, find and replace, tabs and split view, settings and shortcuts, cutover checklist. | #15, #53 |
| M003.2 – Desktop shell on helix | 1.4.0 | Desktop shell on helix ([ADR 0005](adr/0005-nixe-ui-on-helix.md)) | #197 |
| M003.1 – Git history and review | 1.5.0 | History per note with diff and restore, changes since the last sync, and branches of Claude Code reviewed note by note. | #89, #90 |
| M003.3 Helix shell polish | 1.5.0 | Helix shell polish |  |
| M004.1 – Comforts | 1.6.0 | Folding, bookmarks, word count, merge and extract notes, themes and CSS snippets, find and replace across the vault. | #91 |
| M004.2 – Beyond Obsidian | 1.7.0 | What Obsidian does not offer: several folders in one workspace, global quick capture, export as HTML, PDF and static site. | #92, #93, #94, #229 |
| M004.3 Git view and history | 1.9.0 | Git view and history for users without Git knowledge, terminal and agent panel | #291, #313, #314 |
| M005 – Live preview | 1.9.0 | Editor stages 2 and 3: hide Markdown syntax outside the cursor line, widgets for checkboxes, images, embeds, callouts, tables, math. | #55 |
| M005.1 Live preview polish | 1.10.0 | Live preview polish: tables and frontmatter, text size, folded properties, view modes, table editing | #373 |
| M005.2 Browser build and e2e | 1.10.2 | Browser build with a fake backend, e2e tests and screenshots ([frontend/demo.md](frontend/demo.md)) | #399 |
| M005.3 Fixes and preview tabs | 1.11.0 | Fixes and preview tabs | #415, #428 |
| M005.6 Angular 22.3 and fixes | 1.11.1 | Angular 22.3 and fixes |  |
| M005.4 Log | 1.12.0 | Log ([backend/logging.md](backend/logging.md)) | #409 |
| M005.5 Vault conventions | 1.13.0 | Vault conventions: `.nixe/`, what goes into Git ([ADR 0007](adr/0007-vault-configuration-in-nixe.md), [vault-git.md](vault-git.md)) | #435, #436, #437, #462 |
| M005.7 EPUB reader | 1.14.0 | EPUB reader ([ADR 0009](adr/0009-epub-reader-foliate-js-sandbox-and-storage.md), [frontend/epub.md](frontend/epub.md)) | #460 |
| M005.8 Links | 1.15.0 | Links: a bookmark library in the vault, stage 1 ([ADR 0010](adr/0010-links-a-bookmark-library-in-the-vault.md), [links.md](links.md)) | #479 |
| M005.9 PDF export | 1.16.0 | PDF export ([export.md](export.md)) | #598 |
| M006 – Bases | 1.17.0 | Database views over note properties from .base files: filters, formulas, table and card views. | #56 |
| M006.1 Links view | 1.18.0 | Links view |  |
| M008 Forms on helix-ui | 1.18.1 | Forms and controls on the helix-ui primitives, before the texts are marked for translation in M009 (#665). | #665 |
| M008.1 Dialog sizes | 1.18.2 | Dialog sizes |  |
| M006.2 EPUB reader polish | 1.19.0 | The EPUB reader looks and works like the rest of Nixe: theme colors, line width and columns, header and page turning, table of contents (#614). Also small fixes of the terminal and the file tree. | #616, #617, #618, #619, #737 |
| M014 Settings on helix | 1.19.0 | Settings on the helix settings view | #727 |
| M006.3 Links bookmark manager | 1.20.0 | The Links view becomes a bookmark manager like Linkwarden: navigation column, cards, dashboard, collections, a New Link dialog (#677). | #677, #738 |
| M006.4 Bases in the app | 1.20.0 | Create, list and edit bases in Nixe and show every file of the vault as a row, before the UI editor of M012 (#666). | #666 |
| M011 Agent scripts | 1.20.0 | Run saved agent prompts on the open note and on files that arrive in a watched folder (#295, ADR 0011). | #295, #750 |
| M007 Maintenance | 1.23.0 | Toolchain and build: Node.js 26, a pinned Rust toolchain, the Windows MSI with a pre-release version. | #735 |
| M010.1 PDF tab | 1.23.1 | PDF files open as a tab with a reading position ([frontend/pdf.md](frontend/pdf.md)) | #752 |
| M010.2 Highlights | 1.23.1 | Highlights in books, PDFs and saved pages become quotes in a note ([highlights.md](highlights.md)) | #753 |
| M012 Bases editor and views | 1.23.1 | Change a base through the UI, further views and the rest of Obsidian's Bases functions (#640). | #640 |
| M009 German UI | 1.24.0 | German as the second UI language through @angular/localize, error codes from the Rust core, the native menu (#315). | #315 |
| M009.1 UI fixes | 1.24.1 | UI fixes |  |
| M010 iOS MVP | 1.27.0 | The desktop feature set on iOS: mobile layout, native Swift plugins, sync on open and close (#54); the inbox for photos and scans (#591). | #54, #352, #499, #591 |
| M010.3 Usability | 1.27.0 | Usability: shortcuts and visible places for common actions, bases without YAML, links in few steps | #1003, #1004, #1005 |
| M013 Plugin system | 1.27.0 | Plugin system shaped like Obsidian's (manifest, lifecycle, common API subset) with partial compatibility for selected Obsidian plugins (#57). | #16, #57 |
| M015 Vault skills in the app | 1.27.0 | Vault skills in the app ([vault-skills.md](vault-skills.md)) | #1119, #1157 |
| M016 Helix app frame | 1.30.1 | Helix app frame: `@gravionlabs/helix-app` replaces `@gravionlabs/helix-desktop` |  |
| M018 Agent in the terminal | 1.31.0 | The agent in the terminal: opens by default and knows the open note | #1360 |
| M020 Docs site on Starlight | 1.36.0 | Docs site on Astro Starlight with the shared theme | #1425 |
| M017.1 Release | 1.56.0 | Release: a release is complete before it is published | #1579 |
| M017.2 Sync | 1.56.0 | Sync: Git sync reports what reached the remote and never loses a save | #1577 |
| M017.3 Tabs and saving | 1.57.0 | Tabs and saving: open tabs follow the files on disk | #1578 |
| M017.4 Links and index | 1.57.0 | Links and index: links resolve like in Obsidian | #1581 |
| M017.6 Phone | 1.58.0 | Phone: every view reachable and the tabs under control | #1583 |
<!-- /roadmap:shipped -->

M001, M001.1 and M003 together were the desktop MVP: file tree, editor, `[[wikilinks]]` with
backlinks, search and Git sync. M000 gated Git sync and iOS only; the desktop viewer, index and
editor did not wait for it.

### Current

<!-- roadmap:current -->
| Milestone | Version | Content | Features |
|---|---|---|---|
| M017 Find, write and iPhone |  | Find, write and iPhone: tasks view, saved searches, the graph in 2D and 3D, mind maps, the formatting toolbox, vault configuration and own profiles in the app, the panels on helix-app, TestFlight builds for the iPhone, the mobile shell; open: photos into the inbox from the iPhone | #755, #756, #759, #761, #762, #763, #1089, #1095, #1192, #1207, #1208, #1394, #1395, #1441, #1461 |
<!-- /roadmap:current -->

### Planned

<!-- roadmap:planned -->
| Milestone | Version | Content | Features |
|---|---|---|---|
| M017.5 Plugins |  | Plugins run in the app ([ADR 0023](adr/0023-plugin-code-runs-from-a-custom-protocol-under-the-csp.md)) | #1582 |
| M017.7 German UI |  | The German UI covers every view (no open issue) | #1584 |
| M017.8 CI and docs |  | CI and docs: CI checks what ships; docs, site and README describe the app as it is | #1580, #1585 |
| M019 App Store |  | App Store: product page texts, screenshots and header image of the iPhone app, built with the iOS 27 SDK (no open issue) | #1384 |
<!-- /roadmap:planned -->

The Features and their sub-issues are on the Epic. Within a milestone a PBI starts when its
blockers are done; the PBIs of a Feature are created with the planner when its milestone comes up.

## Objectives

The open Objectives are the outcomes the next milestones are planned against. None requires another.
The table also lists the open Epics.

<!-- roadmap:objectives -->
| Objective or Epic | Outcome |
|---|---|
| [#743](https://github.com/GravionLabs/nixe/issues/743) | Nixe on the iPhone: read, capture and sync |
| [#744](https://github.com/GravionLabs/nixe/issues/744) | Semantic search over the vault |
| [#1480](https://github.com/GravionLabs/nixe/issues/1480) | Nixe on Android: read, capture and sync |
| [#1936](https://github.com/GravionLabs/nixe/issues/1936) | Nixe keeps up with the daily features of Obsidian |
| [#1937](https://github.com/GravionLabs/nixe/issues/1937) | People beyond the first users install and sync Nixe without help |
<!-- /roadmap:objectives -->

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
