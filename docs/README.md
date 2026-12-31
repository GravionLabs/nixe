# Nixe — Architecture Documentation

Nixe is a [Tauri 2](https://tauri.app) desktop app: an Angular single-page app running
inside a native WebView, backed by a Rust core for anything that needs real OS
access (file I/O, the file watcher, the native menu, single-instance handling) and, as the
vault app grows, the vault index and Git sync.

This folder is real documentation, and also doubles as a fixture: open it with
**File → Open Folder…** to exercise the sidebar tree, nested folders, cross-file
links and Mermaid rendering all at once.

## Checks

`pnpm check:changed` checks what a branch changed before the pull request: format, lint, types,
related tests and the repository checks, with the Rust steps when `src-tauri/` or a file the crate
embeds changed. CI also runs `pnpm lint`, `pnpm build`, `pnpm e2e`, the tests of
`extension/` and the site.

## Map

- [architecture.md](architecture.md) — process boundary, IPC, startup sequence
- [workspaces.md](workspaces.md) — several folders in one window
- [capture.md](capture.md) — the global shortcut and the capture window
- [cli.md](cli.md) — querying the vault from the terminal
- [export.md](export.md) — a note as standalone HTML, PDF or print
- [mcp.md](mcp.md) — the read-only MCP server for agents, its write tools and review branches
- [updater.md](updater.md) — auto update, signing and key handling
- [Vault configuration](adr/0007-vault-configuration-in-nixe.md) — `.nixe/config.json`, `.nixe/bookmarks.json`, `.nixe/local/`, the import from `.obsidian/`
- [vault-config-schema.md](vault-config-schema.md) — the JSON Schema of `.nixe/config.json`, the Zod schema, the agreement tests, the command `validate_vault_config`
- [Vault profiles](adr/0019-vault-profiles-a-manifest-that-the-core-applies.md) — a vault type as a manifest in `src-tauri/profiles/`, the engine of the core, `nixe vault setup`, the key `profiles`
- [Fetched vault profiles](adr/0020-what-a-profile-from-a-git-repository-may-bring.md) — what a profile from a Git repository may bring: the allowed fields, the guards for the agent rules and the skills, the pinned commit
- [Mobile shell](adr/0021-a-mobile-shell-of-its-own-for-the-iphone-and-the-ipad.md) — the iPhone and the iPad get a mobile shell chosen by platform; menu variant B; the iPad in the mobile shell
- [Git token on Android](adr/0022-the-git-token-on-android.md) — a non-exportable AES-GCM key in the Android Keystore encrypts the tokens; own Kotlin code, no plugin
- [Plugin code under the CSP](adr/0023-plugin-code-runs-from-a-custom-protocol-under-the-csp.md) — plugin code comes over the custom protocol `nixe-plugin`, the only new script source; desktop only at first
- [vault-profiles.md](vault-profiles.md) — the built-in manifests `para`, `school`, `teacher`, their schema and the tests that keep them equal to the old assets
- [vault-from-template.md](vault-from-template.md) — moving a vault that still has the skill copies of a retired template repository
- [vault-git.md](vault-git.md) — what a vault commits and what not, the `.gitignore` block
- [cutover.md](cutover.md) — the checklist for replacing Obsidian
- [roadmap.md](roadmap.md) — the milestones of the vault app, shipped and next
- [ai-review.md](ai-review.md) — reviewing the changes of an agent on its own branch
- [ratchets.md](ratchets.md) — the debt that may only shrink: file size, skipped tests, lint suppressions, waits in specs
- Rules for coding agents, read with [AGENTS.md](../AGENTS.md) when its condition applies: [dependencies](agents-md-refs/dependencies.md), [gate script](agents-md-refs/gate.md), [issues and milestones](agents-md-refs/planning.md). `pnpm check:agents-md` (the `checks` job of CI) keeps each of these files and `AGENTS.md` within 8,000 characters and fails for a reference file that no `AGENTS.md` names
- [releasing.md](releasing.md) — the release workflow, signing and notarization
- [ios.md](ios.md) — the iPhone app: install through TestFlight, first start, sync, limits against the desktop, the share extension, the toolchain, the TestFlight workflow and the owner's setup at Apple
- [app-store/README.md](app-store/README.md) — the texts of the App Store product page, one file per field, and which field of App Store Connect each one fills
- [android.md](android.md) — the Android app: setup of SDK and NDK, run on an emulator or a device, the debug build
- [Portable workspaces](adr/0008-location-variables-and-own-root-names-for-portable-workspaces.md) — location variables in root paths, own root names
- [EPUB reader](adr/0009-epub-reader-foliate-js-sandbox-and-storage.md) — foliate-js, the sandboxed iframe, files through the Rust core, books outside git
- [Links](links.md) — the bookmark library in the vault: the link note, the folder role `links`, the archive ([ADR 0010](adr/0010-links-a-bookmark-library-in-the-vault.md))
- [tasks.md](tasks.md) — the Tasks view: the open tasks of all notes grouped by note and heading, opening a task at its line
- [tags.md](tags.md) — the Tags view: all tags of the vault as a tree with note counts, a click searches
- [mind-map.md](mind-map.md) — the mind map tab: the tree of a note, a tag or a search, its entry points, keys and limits
- [bases.md](bases.md) — `.base` files, their embeds and `base` blocks as tables and cards of the notes
- [agent-scripts.md](agent-scripts.md) — saved agent prompts in the vault: trust and grants, running on a note, output targets, folder triggers ([ADR 0011](adr/0011-agent-scripts-in-nixe.md))
- [plugins.md](plugins.md) — the plugin list in the settings (disabled by default, the enable gate), the plugin host for Obsidian plugins: what it maps, the compatibility matrix of the four target plugins, Number Headings and Calendar, the CSP
- [vault-skills.md](vault-skills.md) — the Skills view: the skills of the vault with call, description, argument hint and origin, opening `SKILL.md`, the filter, when the list is read again
- [Teacher vault](adr/0018-the-teach-group-and-the-teacher-vault.md) — the group `teach`, the roles of a teacher vault, units by subject and year, no pupil data
- [Textbook apps spike](spikes/textbook-publisher-apps.md) — may the textbooks of the publisher apps (BiBox, Klett, Cornelsen) be a source for the teach skills: terms, § 95a UrhG, recommendation
- [HelixDynamicForm spike](spikes/helix-dynamic-form-vault-config.md) — can HelixDynamicForm (helix-zod) carry the vault configuration: list, map, union, folder picker, what is missing
- [Angular naming](adr/0012-keep-the-role-suffixes-of-angular-classes.md) — role suffixes of components, services and directives
- [PDF tab](adr/0013-pdf-tab-pdfjs-sandbox-and-storage.md) — PDF.js, what a PDF may do, files through the Rust core, the reading position
- [No web tab](adr/0014-web-pages-open-in-the-system-browser-no-web-tab.md) — web links open in the system browser; why a child webview was dropped
- [highlights.md](highlights.md) — highlights of books, links and PDFs: one Markdown file each in `.nixe/highlights/`, anchors, the passage link ([ADR 0015](adr/0015-highlights-one-markdown-file-each-in-the-vault.md))
- [ADR 0016: i18n](adr/0016-i18n-with-angular-localize-and-translations-at-startup.md) — `@angular/localize`, translations loaded at startup, the id scheme and the missing-translation check
- [ADR 0017: vault skills](adr/0017-the-vault-skills-live-in-this-repository.md) — the groups `vault`, `school` and `teach` in `skills/`, the release channel, their checks, moving a vault from the old source
- [adr/](adr/) — architecture decisions
  - [ADR 0024](adr/0024-releases-from-main-with-gitversion-built-and-published-by-release-yml.md) — Releases from main with GitVersion, built and published by release.yml
  - [ADR 0001](adr/0001-release-versioning-automation.md) — Automated, GitVersion-driven releases via GravionLabs/ci (superseded by ADR 0024)
  - [ADR 0002](adr/0002-nixe-stays-a-lean-markdown-viewer-no-obsidian-rewrite.md) — Nixe stays a lean Markdown viewer; no Obsidian rewrite
  - [ADR 0003](adr/0003-nixe-becomes-a-vault-app-with-editing-and-git-sync.md) — Nixe becomes an Obsidian-compatible vault app with editing and Git sync
  - [ADR 0004](adr/0004-tauri-on-ios-go-git2-for-git-sync-native-swift-only-for-file-access-outside-the-sandbox.md) — Tauri on iOS: go, git2 for Git sync, native Swift only for file access outside the sandbox
  - [ADR 0005](adr/0005-nixe-ui-on-helix.md) — Nixe UI on helix
  - [ADR 0006](adr/0006-terminal-and-agent-panel.md) — Terminal and agent panel
- [backend/README.md](backend/README.md) — the Rust core (`src-tauri/`)
  - [backend/tauri-commands.md](backend/tauri-commands.md) — the command surface
  - [backend/access.md](backend/access.md) — what the webview may read and write
  - [backend/logging.md](backend/logging.md) — the log file `nixe.log`
  - [backend/file-watching.md](backend/file-watching.md) — live reload
  - [backend/tests.md](backend/tests.md) — scratch directories in Rust tests, Clippy and cargo-deny
  - [backend/vault-profiles.md](backend/vault-profiles.md) — the profile engine: loading the built-in and own profiles and those of Git repositories, `apply`, the golden vaults
- [frontend/README.md](frontend/README.md) — the Angular app (`src/`)
  - [frontend/markdown-pipeline.md](frontend/markdown-pipeline.md) — Markdown → HTML
  - [frontend/editor.md](frontend/editor.md) — CodeMirror editor and saving
  - [frontend/vault-config.md](frontend/vault-config.md) — editing `.nixe/config.json` in a tab: the form of the folder roles, JSON with marks and completion, save and conflicts
  - [frontend/new-vault.md](frontend/new-vault.md) — "New vault…": folder, profiles, language, preview and creation
  - [frontend/vault-profiles.md](frontend/vault-profiles.md) — "Vault profiles…": copy a built-in profile, show and delete the own ones, add Git repositories with profiles
  - [frontend/bookmarks.md](frontend/bookmarks.md) — bookmarks of notes, headings and searches
  - [frontend/saved-searches.md](frontend/saved-searches.md) — searches saved under a name in `.nixe/searches.json`
  - [frontend/state-management.md](frontend/state-management.md) — signals & navigation
  - [frontend/epub.md](frontend/epub.md) — the EPUB reader tab
  - [frontend/pdf.md](frontend/pdf.md) — the PDF tab and PDF.js: page navigation, keys, links, the loader, its bundled files and the CSP
  - [frontend/i18n.md](frontend/i18n.md) — the language setting, the translation loaded at startup, extracting texts and the check of the German translation
  - [frontend/i18n-glossary.md](frontend/i18n-glossary.md) — the German words for the recurring terms
  - [frontend/terminal.md](frontend/terminal.md) — the terminal panel with xterm.js
  - [frontend/graph.md](frontend/graph.md) — the Graph tab: the notes and links of the vault, drawn with three.js
  - [frontend/graph-layout.md](frontend/graph-layout.md) — the force layout of a graph and its web worker
  - [frontend/demo.md](frontend/demo.md) — the demo build, e2e tests and screenshots
- [CONTRIBUTING.md](../CONTRIBUTING.md), [SECURITY.md](../SECURITY.md), [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md) — how to contribute, to report a vulnerability and to treat each other; the issue forms are in `.github/ISSUE_TEMPLATE/`
- [site.md](site.md) — the public site on GitHub Pages (`site/`): pages, screenshots, downloads, build and deployment
- [theming.md](theming.md) — themes, CSS snippets and the CSS variables
- [STYLEGUIDE.md](STYLEGUIDE.md) — UI rules of Nixe and its deviations from the Helix base guide
- [skills/vault.md](skills/vault.md) — the agent skills of the group `vault` in `skills/vault/`, what each does, how they install and are tested
- [skills/school.md](skills/school.md) — the agent skills of the group `school` in `skills/school/`, what each does, how they install and are tested; the evals in `evals/`
- [skills/teach.md](skills/teach.md) — the agent skills of the group `teach` in `skills/teach/`, what each does, how they install and are tested

## System at a glance

```mermaid
flowchart LR
    subgraph OS["Operating system"]
        FS[("File system")]
        Menu["Native menu"]
    end

    subgraph WebView["WebView (Angular)"]
        UI["Toolbar / Sidebar / Viewer"]
        MD["MarkdownService"]
        DOC["DocumentService"]
        WS["WorkspaceService"]
    end

    subgraph Core["Rust core (src-tauri)"]
        CMD["Tauri commands"]
        Watcher["Debounced file watcher"]
        State[("AppState")]
    end

    Menu -- "menu event" --> UI
    UI --> DOC & WS
    DOC -- "invoke" --> CMD
    WS -- "invoke" --> CMD
    CMD --> FS
    CMD --> State
    Watcher -- "file-changed event" --> DOC
    FS -. "changes" .-> Watcher
    DOC --> MD --> UI
```

See [architecture.md](architecture.md) for the details behind each box.

## Demo build

The full description, with how to add the answer for a new command and a test, is in [frontend/demo.md](frontend/demo.md).

`pnpm start:demo` serves the app in a plain browser on port 1422 (`ng serve --configuration demo`). `tsconfig.demo.json` replaces every `@tauri-apps/*` module with a stand-in in `src/demo/tauri/`; the commands are answered by `DemoBackend` (`src/demo/kit/`) from an in-memory vault with fixed notes and a fixed clock (`src/demo/nixe/`), a seeded Git history with open changes and a branch to review (`git.ts`), in-memory workspaces and a terminal that echoes (it answers `ls` and `nixe tasks` from the demo vault, `src/demo/nixe/shell.ts`). `src/demo/nixe/demo.spec.ts` fails when a command of `core/file/backend-*.ts` or `core/terminal/terminal-backend.ts` is neither answered nor listed with a reason in `excluded.ts`; the specs in `src/demo/e2e/` call the typed wrappers of the app against the demo backend per area (Git view, History, Settings). A command nobody answered is listed in `window.__demoFailures`; every call is recorded in `window.__demoCalls`. With `?backend=fake` the page uses the scripted variant instead (`src/demo/kit/fake.ts`, `createFakeBackend(answers)`): it answers only what an init script sets in `window.__demoScript` or a test sets at runtime with `window.__demo.answer(command, value)`, fails every other command by name, pushes events with `window.__demo.emit(event, payload)` and lists the calls with `window.__demo.calls(command?)`. The production build excludes `src/demo`.

`pnpm e2e` runs the Playwright tests in `e2e/` (`playwright.config.ts`) against the demo dev server (`webServer` starts `pnpm start:demo`, or reuses a running one locally), in Chromium, in a light and a dark project, with reduced motion; the light project runs every test, the dark one only the tests tagged `@theme` (those whose result depends on the theme), and before a release every test (`release.yml` sets `E2E_DARK_ALL` on a push to `main` and publishes nothing when they fail); `e2e/epub.e2e.ts` and `e2e/pdf.e2e.ts` run in a `webkit` project as well. `e2e/smoke.e2e.ts` runs on the demo variant, `e2e/interaction.e2e.ts` on the fake variant (`?backend=fake`, answers in `e2e/fake-vault.ts`) and asserts an action by its recorded call. `e2e/fixtures.ts` fails every test on a `pageerror`, a `console.error` or an entry of `window.__demoFailures`; `e2e/steps.ts` holds the steps (`ready`, `openNote`, `openPalette`, `takeCalls`, …) (`pnpm screenshots` keeps its own plain-JS step helpers in `scripts/screenshots/views.mjs`). Tests wait on conditions: the oxlint rule `nixe-e2e/no-wait-for-timeout` (`e2e/lint/plugin.mjs`, probe in `src/testing/lint-probe.spec.ts`) rejects `waitForTimeout`. `e2e/a11y.e2e.ts` scans the main screens, also on a phone, with axe and fails on a new serious or critical violation: all rules in the light project, the contrast in the dark one as well, and in both the contrast of the borders and fills of controls with the check of Helix ([frontend/demo.md](frontend/demo.md#accessibility-scan)). CI runs the tests in three parallel `e2e` jobs (Chromium 1/2, Chromium 2/2, WebKit), a required check for frontend changes (part of `ci`'s `needs`); a failed job uploads its report and traces. The first run needs `pnpm exec playwright install chromium webkit`.

### Screenshots

`pnpm screenshots [name...] [--out <dir>]` writes `<name>-light.png` and `<name>-dark.png` for the docs and the site (default folder `site/public/screenshots`). `scripts/browser/playwright.mjs` installs Chromium when it is missing, starts the demo server on port 1422 (or reuses the one that runs) and opens a page per theme with a fixed clock, no animation and a 1280×800 window (the `phone-*` views narrow it to 393×852), so two runs give the same images. `scripts/screenshots/views.mjs` lists the views (`start`, `editor`, `backlinks`, `settings-appearance`, `settings-toolbar`, `settings-locations`, `epub-reader`, `epub-highlight-menu`, `link-highlight-menu`, `pdf-reader`, `pdf-highlight-menu`, `clone`, `scripts`, `skills`, `script-trust`, `script-result`, `script-offered`, `links-dashboard`, `links-collection-menu`, `links-selected-collection`, `graph`, `new-vault`, `base-table`, `base-cards`, `base-kanban`, `git`, `git-compare`, `git-review`, `history`, `settings-sync`, `terminal`, `skill-tab`, `skill-run`, `new-vault-school`, `new-vault-teacher`, `graph-filters`, `mind-map`, `graph-local`, `graph-3d`, `graph-hover`, `daily-note`, `settings-shortcuts`, `settings-export`, `vault-config`, `search`, `tasks`, `tags`, `phone-editor`, `phone-reading`, `phone-note-sheet`, `phone-tab-overview`, `phone-drawer`, `phone-settings`; those of the phone layout are in `phone-views.mjs`, `tasks` and `tags` in `tag-views.mjs`) and the step helpers (`ready`, `openNote`, `searchFor`, …) that the e2e tests reuse. The server on port 1422 is reused when one answers, also one of another checkout. An unknown view name is an error (exit 2). A command the demo backend does not answer fails the run with its name; a view that fails leaves `tmp/shots/failed-<name>-<theme>.png` (git-ignored).
