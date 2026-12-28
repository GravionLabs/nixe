# State management & navigation

There is no central store. Each service owns a handful of `signal()`s, exposes
`computed()`s derived from them, and components read those directly in their
templates — Angular's fine-grained reactivity does the rest.

## Following a link

This is the path most user interaction takes: click a link in the rendered Markdown,
end up on a new document, with the sidebar tree following along.

```mermaid
sequenceDiagram
    participant User
    participant Viewer as ViewerComponent
    participant Resolver as link-resolver.ts
    participant Doc as DocumentService
    participant App as AppComponent (effect)
    participant WS as WorkspaceService

    User->>Viewer: clicks a link
    Viewer->>Resolver: classifyHref(href)
    Resolver-->>Viewer: {kind: "local", path, anchor}
    Viewer->>Resolver: resolveLocalLink(path, {currentFile, wikiRoot, exists})
    loop candidate paths (relative / wiki-root / absolute × plain / ADO name × ± ".md")
        Resolver->>Doc: backend.isFile(candidate)
    end
    Resolver-->>Viewer: first existing candidate, or null
    alt resolved to a Markdown file
        Viewer->>Doc: open(resolved, {anchor})
        Doc->>Doc: content/path/wikiRoot signals updated
        Note over App: effect() watching doc.path()
        App->>WS: reveal(path)
        WS->>WS: expand tree nodes down to the file
    else resolved to another file type
        Viewer->>Viewer: open_file(resolved) — the core opens, asks or refuses
    else not found
        Viewer->>Viewer: notify("File not found: …")
    end
```

Two things worth noticing:

- **`resolveLocalLink` tries several candidates in order** — see
  [`localCandidates`](../../src/app/core/markdown/link-resolver.ts) — so the same link
  syntax works whether the target is a plain relative file or an Azure DevOps wiki
  `/Absolute-Page` link with `-`/`%2D` space/hyphen encoding.
- **The tree "follows" navigation passively.** `AppComponent`'s constructor registers
  an `effect()` on `doc.path()` that calls `workspace.reveal()`; `DocumentService` and
  `WorkspaceService` don't reference each other directly. That's also why opening a
  link never has to know whether a folder is even open.

## Back / forward history

`DocumentService` keeps its own `history: string[]` + `historyIndex` — deliberately not
reusing the browser's `History` API, since there's no browser chrome or URL bar to
begin with. `open()` truncates any forward history and appends, matching how browsers
behave when you navigate after going back.

```mermaid
stateDiagram-v2
    [*] --> Empty
    Empty --> A: open(A)
    A --> B: open(B)
    B --> C: open(C)
    C --> B2: back()
    note right of B2: historyIndex-- (content = B)
    B2 --> A2: back()
    A2 --> B3: forward()
    B3 --> D: open(D)
    note right of D: forward history (C) is discarded
```

## Persisted vs. ephemeral state

`SettingsService` is the only service that touches `localStorage` (theme, math toggle,
sidebar width/visibility, last opened folder — restored on the next launch via
`AppComponent.initDesktopIntegration`). `DocumentService` and `WorkspaceService` are
pure in-memory state: closing and reopening the app re-derives the tree and the
default page from disk rather than restoring exact scroll/expand state.

### Recent vaults

`SettingsService.recentVaults` holds the last five opened folders, newest first, and
`vaultStates` the open note and the sidebar, backlinks and outline visibility of each of them, with
the width of the right panel and the width and visibility of the table of contents of a book
([epub.md](epub.md)) (`core/workspace/recent-vaults.ts`). `WorkspaceService.openFolder` saves the state of the vault it
leaves and restores that of the vault it opens (a vault opened for the first time keeps the current
panels and shows its default page). `File → Open Recent…` and the command `open-recent` show the
recent vaults in the palette (`~` mode; `RecentPickerService` holds the list and opens a vault); a vault whose folder no longer exists is removed from the list and a
message tells so, also at startup.

`SettingsService.recentNotes` holds the recently opened notes of each recent vault, vault-relative and
newest first, at most `MAX_RECENT` (50) per vault (`core/switcher/recent-notes.ts`, #1407). `SwitcherService.noteOpened`
writes it and `SwitcherService.recentNotes` reads the list of the open vault, so the palette, the start page
and the drawer of the phone find the recent notes again after a restart. The lists follow the recent vaults:
a vault that leaves the list takes its notes with it, a moved vault keeps them. An older version ignores the field.

`SettingsService.graphChoices` holds the filters, *Color by*, *Local graph* and *Depth* of the last Graph
tab of each recent vault (`core/graph/graph-choices.ts`, #1476); `GraphService` reads and writes it
([Graph tab](graph.md#saved-choice)). It follows the recent vaults like `recentNotes`.

### Tabs and split view

`TabsService` (`core/tabs/`) holds one or two panes (the second one to the right), each with tabs. A
tab has its own injector with its own `DocumentService`, `EditorService` and `OutlineService`, so
its back/forward history, scroll position and mode (viewer or editor) belong to the tab. `PaneComponent`
is created with that injector (`WorkspaceComponent` uses `ngComponentOutlet`), so the viewer and the
editor inside need no knowledge of tabs.

`TabsService` knows no reader. `EpubTabsService` (`core/epub/`) and `PdfTabsService` (`core/pdf/`) read
a book or a PDF and then ask `TabsService` for its tab; `PdfTabsService` also owns the document until
the tab closes ([pdf.md](pdf.md#who-owns-what)). `ReaderTabsService` (`core/links/`) picks one of them
by the path. The general open functions (`openPreview`, `openInNewTab`, `openPinned`) hand a PDF to
the token `PDF_OPENER` (`core/tabs/pdf-opener.ts`), which `app.config.ts` provides with
`PdfTabsService`, so nothing in `core/tabs/` imports `core/epub/` or `core/pdf/` except types.

The app-wide `DocumentService`, `EditorService` and `OutlineService` (`ACTIVE_TAB_PROVIDERS` in
`app.config.ts`) are stand-ins that forward to the shown tab of the focused pane. Everything outside
the panes (backlinks, outline, commands, the toolbar, the vault operations) therefore follows the
focus without change. A click or focus inside a pane focuses it.

External changes reach every tab of a note, shown or hidden, in either pane (#1594). Two sources
report them: the file watcher of the note of the focused pane (`file-changed`, to
`TabsService.onExternalChange`) and the vault watcher (`vault-changed`): `AppEventsService` hands its
batches with the vault root to `TabsService.onVaultChanged`, which takes the `modify` entries. After
a scan that follows lost events (`vault-rescanned`) `reloadVaultTabs` reads every tab of a file
in the vault again. They
cover the app's own vault-wide writes too (relink after a rename, replace, undo, a pulled version), not
only the tabs' own saves. Each tab's `DocumentService.onExternalChange` reads the disk text: a tab
without an open editor (hidden, or in the reading view) takes it as its content; an open editor
reloads when it is clean and shows the conflict bar when it has unsaved text; its own writes are
ignored (`ExternalChangeTracker`). An editor that is still opening its note takes the disk text as
the content it is built from. Activating a tab reads its note again, so a change no event reported
is shown too, and the editor that is built then and its autosave start from the text on disk.

A reload waits for the core to confirm that the file is UTF-8. After that wait the editor writes
what the user typed meanwhile (refused, as below) and checks the change a second time against the
current saver and tracker: typed text raises the conflict bar instead of being replaced.

No save of the editor overwrites a change it has not seen (#1666). Every write of its `AutoSaver`
passes the disk text it expects (`checked`: the text the editor was built from, last wrote or took
over, `ExternalChangeTracker.shared`), and the core writes only while the disk holds it
(`replace_text_file`). A refused save keeps the text unsaved and shows the conflict bar with the disk
text: "Reload" takes it, "Keep mine" writes over exactly that text (refused again when the disk
changed once more). A note that is left while its save is refused gets the typing as a copy next to
it, as with any open conflict.

The writes made outside the editor from a text the user saw are checked too
(`DocumentService.writeOver`): a task checkbox and a property edit of the reading view (#1665), a
property changed in the properties panel while the note is not edited, and "Save" of the merge dialog,
which writes over the text the original held when the merge started (#1837). When the note changed in
between, nothing is written and a notice says so; the merge dialog stays open with the merged text,
and the conflict copy stays.

A rename, move or trash made in the app reaches every tab of the file, shown or hidden, in either pane
(#1595). Before the file moves or goes, `TabsService.flushFiles` writes what the tabs of it (or below a
folder) hold unsaved: the YAML of base tabs and the text of every open editor, so no editor writes to
the old path afterwards and recreates the note. After a rename or move, `VaultOpsService.follow` calls
`TabsService.renameFileTabs`: base and image tabs take the new path, and each tab's
`DocumentService.relocate` points its note and its back/forward entries to the new path without
reading the note again; the file watcher follows the shown note. A trashed file empties its note tabs
in both panes (`TabsService.closeFileTabs`). Renames made outside the app reach the tabs through the
watcher only.

Leaving a tab (switching, adding or showing another tab in its pane) writes its editor's unsaved text
first: the file watcher moves to the newly shown note only after that write (#1597). The core allows a
write outside the vault only in the folder of the watched note, so the last edits of a note outside the
vault would otherwise be refused once the watch has moved. A failed write does not hold the watch back.
Focusing the other pane of a split does not write the unfocused pane's editor (follow-up).

- Preview and pinned tabs (#416): a tab is *preview* (`Tab.pinned` is false; its title is italic, the
  tooltip adds "(preview)") or pinned. A click on a note (file tree, search, backlinks, related notes, bookmarks,
  quick switcher, wikilinks, link preview) calls `TabsService.openPreview`: a pinned tab that shows the
  note is focused; else the shown tab takes it when it is empty, else the preview tab of the focused pane is
  replaced (history stays), else a preview tab is added. A double click calls `openPinned`: the preview tab
  that shows the note turns pinned, else a new pinned tab opens. The first click opens at once; the double
  click only pins, nothing waits for a timeout. `+`, ⌘/Ctrl+click, *Open in new tab*, the views (settings,
  health, compare, review) and the copy of *Split right* are pinned. A preview tab turns pinned on the first
  edit or a save (the `typed`/`wrote` hooks of `DocumentService`, so a preview tab never has unsaved
  text), on a double click on its title, with the command `keep-tab-open` (⌘/Ctrl+Alt+K) or the tab
  menu entry *Keep open*, and when it is moved. A pane has at most one preview tab. The layout of a vault stores
  `preview` per tab (`TabState`; an older layout reads as pinned). The setting `previewTabs` (Editor, on by
  default) turns it off: a click opens the note in the shown tab as before, nothing is italic and *Keep open*
  does nothing; open tabs stay as they are.
- Closing several tabs: the tab menu offers *Close*, *Close others* (the chosen tab stays and is
  shown), *Close to the right* (the chosen tab is shown when the shown one was among the closed) and
  *Close all*. They act on the pane of that tab (`closeTab`, `closeOthers`, `closeToTheRight`,
  `closeAll`); *Close all* takes one of two panes with it and leaves one empty tab in the last one.
  `canClose` hides an entry that has nothing to close. Typed text is written as with *Close*: the
  editor of the shown tab writes it when it goes, and a hidden tab wrote it when it was left.
- Tab limit (#1622): a pane holds at most `MAX_TABS` (50, `core/tabs/layout.ts`) tabs. On the desktop,
  opening one more fails with "At most 50 tabs can be open". In the phone shell (`MobileShellService.active`),
  which shows no tab bar, `addTab` first closes the tab shown least recently that is clean, pinned or not:
  not the shown one, none with unsaved text or YAML (`EditorService.unsaved`) and no profile tab (its form
  keeps its edits in the view). `ShownOrder` (`core/tabs/tab-limit.ts`) marks the shown tab on every
  `watch`; a tab restored with the layout and never shown counts as the oldest, in its order. Only when no
  tab qualifies does the open fail as on the desktop.
- Closed tabs (#1989): `TabsService.closed` (`core/tabs/closed-tabs.ts`) keeps the last
  `CLOSED_TABS_LIMIT` (50) tabs that `closeTab`, *Close others*, *Close to the right* and *Close all*
  closed, as plain data (never the tab or its text); empty tabs and compare views are not kept. `reset`
  (another folder) clears it, nothing is stored. `reopenClosedTab` (`core/tabs/reopen-tab.ts`) puts the
  last one back into its pane (or the focused one) at its place, with its editor mode and line (PDF: page
  and zoom; base: chosen view, sort and YAML mode), after the write of its unsaved text; an entry whose
  file is gone is dropped.
- Commands: `new-tab` (⌘/Ctrl+T), `close-tab` (⌘/Ctrl+W; closes the window when only an empty tab is
  left), `reopen-closed-tab` (⌘/Ctrl+⇧T), `close-other-tabs`, `close-tabs-right` and `close-all-tabs`
  (for the shown tab of the focused pane; they never close the window), `next-tab` / `previous-tab` (⌃Tab, ⌃⇧Tab), `split-right`,
  `unsplit`, `focus-other-pane`.
  ⌘/Ctrl+click on a link, a tree entry or a backlink opens the note in a new tab.
- Shell layout (#896): `AppComponent` only composes the shell. `AppCommandsService` (`core/commands/app-commands.service.ts`)
  registers the commands by topic from `file.commands.ts`, `note.commands.ts`, `window.commands.ts`, `git.commands.ts` and
  `view.commands.ts` (in that order: where two commands share a key, the first registered wins). `AppActionsService`
  (`core/shell/app-actions.service.ts`) holds the toasts, errors, `run`, `openPath` and the export flows, `AppEventsService`
  (`core/shell/app-events.service.ts`) the keydown, the window width and the desktop events (menu, files, drag and drop),
  `PanelStateService` (`core/shell/panel-state.service.ts`) the shown panel tab.
- Focus regions: `FocusService` (`core/shell/focus.service.ts`) registers `focus-file-tree` (⌘/Ctrl+Shift+E),
  `focus-note` (⌘/Ctrl+Shift+N) and `focus-panel` (⌘/Ctrl+Shift+I); the shortcuts can be changed like any other.
  A collapsed sidebar or panel opens first. Escape in the sidebar or the panel returns the focus to the note
  (not in a text field, where Escape cancels the edit). While the focus was moved by a command, `<html>` has
  `data-keyboard-focus` (removed on the next pointer press) and the editor, the viewer and the panel tab show a ring.
- Views as tabs: settings and the vault health report are not notes; they open as a tab
  (`TabsService.openView`, at most one of each: the open one is focused, also in the other pane).
  The tab keeps an empty document, so it never reaches the back/forward history; opening a note into
  it turns it into a note tab. `TabState.view` stores it, so it is restored on start. The tab strip of
  each pane is `HxTabBar` (close, reorder, drag between panes, all-tabs menu).
- Compare view: two versions of a note open as a tab (`CompareService.open`, view `compare`; the
  tab of the same note is reused). The texts live in `Tab.compare` and are not stored: after a restart
  the tab comes back empty. Mode "Rendered" (default) or "Source" is remembered in `localStorage`
  (`nixe.compare-mode`). A `null` text is a version that does not exist (an added or deleted note).
  The diff template exists once, in `shared/diff/DiffComponent`; the Changes list opens this view, and
  Review and History embed the same component (their own callers move to the view in later PBIs).
- The same note in two panes: typing in an editor is passed to the other tabs on that note
  (`DocumentService.typed` → `remote`), an editor there applies it as a change that is not saved
  again; a save marks the write as the pane's own so the watcher does not report a conflict.
- Restoring: the tabs, their history, mode, scroll line, the split and the divider are stored in the
  vault state (`VaultState.layout`, `core/tabs/layout.ts`) and opened again by `WorkspaceService.openFolder`;
  notes that are gone are left out.

## Closing the window

Tauri destroys the window as soon as one `onCloseRequested` listener returns without
`preventDefault`, so only `CloseCoordinatorService` (`core/shell/close-coordinator.service.ts`)
listens; `AppEventsService.initDesktopIntegration` starts it. What must land before the window
closes registers with it and unregisters when it is gone:

- `register(flush)`: the writes. Each `EditorComponent` writes its note (`settle`, a conflict goes
  to a copy), each `BaseComponent` with a YAML source its typed YAML, `FoldStateService` the folds.
- `registerLast(step)`: runs after every flush has landed. `AutoSyncService` registers the sync on
  quit (`onQuit`: it also awaits the last save of a closed editor, then syncs; off unless the
  settings ask for it).

A close request prevents the default, awaits all flushes together, then the last steps, and destroys
the window once; a request that comes while closing waits for the first. A step that rejects or does
not end within its time (flushes 10 s, last steps 20 s; the sync holds itself to 15 s) is logged as a
warning and the window closes anyway. Phones send no close request.

## Settings

`⌘/Ctrl+,` (command `open-settings`, also in the native menu) opens the settings page.

- **Storage.** App settings are one JSON file, `settings.json` in the app config directory
  (`read_app_settings` / `write_app_settings`, written atomically). `SettingsService.load()` runs
  before the app starts (`provideAppInitializer`). Without a file, the old `localStorage` entry
  (`nixe.settings`) is migrated into it (`loadSettings` in `settings-core.ts`); if the file cannot be
  read, the settings stay in `localStorage` and the file is never overwritten. Every key is
  sanitized, so a missing or wrong-typed key falls back to its default.
- **Color mode, density and UI font (#728).** `provideHxSettings(HX_SETTINGS_OPTIONS)` in
  `app.config.ts` gives the helix Appearance page `SettingsService.appearanceStore`, an
  `HxAppearanceStore` over `themeMode`, `uiFontFamily`, `uiFontSize` (10–24 px, default 14) and
  `density` (`comfortable`, `compact` or `null` for the preset's). Its setters sanitize their input;
  the values are kept in `settings.json` (keys `theme`, `uiFontFamily`, `uiFontSize`, `density`).
  helix applies them to `HxTheme` and the root font size; `provideHxTheme({ storageKey: null })`
  keeps `HxTheme` from writing to `localStorage`. `SettingsService.dark` reads `HxTheme.dark()`,
  which follows `prefers-color-scheme` in the mode `system`; `cycleTheme()` rotates system → light → dark.
- **Settings view (#730).** The settings tab is helix's `hx-settings-view`, hosted by
  `SettingsComponent`: the search, the tree of groups and pages, the breadcrumb and the save on change
  are helix's; nixe adds no search or layout of its own. `SettingsPageService` registers nixe's groups
  and pages once with `HxSettingsRegistry`; `builtinSettings()` in `builtin-sections.ts` builds them
  from helix `HxSettingItem`s:

  | Group (order) | Pages |
  | --- | --- |
  | Appearance & Behavior (helix, 0) | `appearance` (helix: Theme, Density, Fonts; nixe adds "Notes" and "Themes and snippets"), `panels`, `shortcuts` |
  | Editor (`editor`, 100) | `editor`, `export` |
  | Vault (`vault`, 200) | `files`, `vault`, `capture`, `locations` (only with the locations source) |
  | Sync & Tools (`sync-tools`, 300) | `sync` (GitHub, Automatic sync, Review), `terminal` (only where the terminal is supported) |
  | General (helix, 1000) | `about` |

  nixe's two Appearance sections reach helix's page through `appearance.extraSections` of
  `HX_SETTINGS_OPTIONS` (`SettingsService.appearanceSections`). Features and plugins register their
  own pages the same way, in a group that is registered first. Nixe's own pages are added in
  `builtinSettings()` (`builtin-sections.ts`) with a `page(id, group, title, order, items)` call (the
  `editor` page is `editorPage()` in `editor-page.ts`, the `about` page `aboutPage()`); the
  groups are `SETTINGS_GROUPS` there (`editor`, `vault`, `sync-tools`) or helix's
  `HX_SETTINGS_GROUP_APPEARANCE` and `HX_SETTINGS_GROUP_GENERAL`.
- **Deep links.** `SettingsPageService.page` and `.collapsed` are the two models of the view, kept in
  memory. `select(id)` sets the page (`GitComponent.openSyncSettings()` opens `sync`); the old id
  `general` is retired to `about`, an unknown id shows the first page.
- **Rows with their own component (#729, #730).** The shortcut, token and locations rows are helix
  `custom` items with `keywords`, so the search finds them (command title and id; token, GitHub and
  keychain; the location variables and their paths). `SettingsComponent` declares one `ng-template`
  each for `ShortcutSettingComponent`, `GitTokenSettingComponent` and `LocationsSettingComponent` and
  hands them to `SettingsPageService.useRows()`; while no host is open the rows are left out. Each
  component takes its row (the item's `row`, typed in `setting-rows.ts`) as the input `item` and keeps
  its own state (token field, location form) as long as the row is shown; a shortcut row cancels its
  recording and drops its unsaved shortcut when it goes.
  The toolbar row and the note of a plugin that used unmapped API
  ([plugins.md](../plugins.md#what-a-plugin-misses)) are `custom` items of the same kind.
- **Obsidian settings** (new-note folder, attachment folder, link format, templates, daily notes) are
  read from `.nixe/config.json` (else their default) by `obsidian_settings` and shown read-only with their source file.
- **Apply at once.** Items read and write the `SettingsService` signals with the same sanitizers as
  before, so changes need no restart. The search (`hxFilterSettings`) matches the group, page and
  section titles, the label, the description and the keywords.

## File tree header

The header of the file tree has the buttons New note, New folder, Sort, Reveal the active note,
Collapse all and Reload file tree; each is a command of the palette too (`new-note`, `new-folder`,
`sort-file-tree-<order>`, `reveal-active-note`, `collapse-all-folders`, `reload-file-tree`). The tree
is kept current by the file watcher; Reload file tree reads it again where the watcher cannot (a
network drive, an exhausted watch limit).

Sort offers file name and modified time, ascending and descending (`treeSort` in `settings.json`,
default `name-asc`). Folders stay first. Name ascending keeps the order of the backend, which honors
an Azure DevOps `.order` file. Reveal expands the folders of the open note and scrolls its row into
view (`WorkspaceService.revealActive`).
The button or command only flashes the row for 2 s; the reveal on a tab switch stays quiet.

### Listed folders

The tree lists a folder that holds a note, a book or a base at any depth, and a folder that holds no
file at all, so a new folder (button, context menu or command `new-folder`) shows at once and after a
restart; the button and the context menu entry start renaming it. A folder whose files are all left
out (other file types, or hidden names, see below) is not listed; "Show all files" lists it, and it
opens without those other file types. Dot files and dot folders do not count and are never listed.
`node_modules` and `target` are never listed either, and a folder that holds nothing but them is
left out like one with only unlisted files. A folder with so many entries that the check gives up
(2000) is listed.

### Hidden files

The tree leaves out the files whose name matches a glob of `treeHidden` in `settings.json`, in every
folder, by default `CLAUDE.md`, `AGENTS.md` and `GEMINI.md` (the instruction files of coding
agents). A folder whose files are all left out is left out too. The list is edited under Settings →
Appearance & Behavior → Panels → "Files hidden in the file tree", separated by commas; a pattern matches the file name only,
case-sensitively, and a pattern that is no valid glob is ignored. An empty list hides nothing. Names
that start with `.` stay hidden in any case.

"Show all files" shows them: in the context menu of the tree, as the command
`toggle-show-all-files` ("Toggle show all files in the file tree") and as a setting (`treeShowAll`,
default off). The tree is read again as soon as the list or the toggle changes.

Only the tree is affected: quick open, search and backlinks still find the files, and a link opens
them. A hidden file in a tab stays open; "Reveal the active note" on it turns "Show all files" on.

In a vault with Git a changed note shows a letter at the right of its row (`M` modified, `A`
added, `U` untracked) and its name in the color of the status; a folder with such notes shows a
dot. The status is the one of `GitService.status()`; the colors are `light-dark()` pairs of Helix
tokens whose contrast on the sidebar is checked in `theme-tokens.spec.ts`. The setting "Git status
in the file tree" (`treeGitStatus`, default on) turns it off.

The filter field above the tree is hidden until a magnifier button in the header of the tree
(tooltip "Filter files", `aria-expanded`) or the command shows it and puts the focus into it; a second
click hides it and clears the filter. While a filter text is set it stays visible and the button
shows as active. The state is not stored: after a restart the field is hidden. The field (command `filter-file-tree`, "Filter file tree", Ctrl/⌘+Alt+F)
narrows the tree to the notes and folders whose name contains the text, case-insensitive. Matching
parts are highlighted, the folders of the matches are expanded (`WorkspaceService.setTreeFilter`
loads the folders from the vault file list) and Escape clears the filter, hides the field and returns the focus to the tree.

## Faking the backend in a spec

`src/testing/fake-backend.ts` replaces the methods of `backend` with spies, so no spec needs the
command names. An answer is given by method name and typed by `typeof backend`; `useFiles` answers
the file commands from files in memory (`replaceTextFile` over a changed text fails as in the core).
A method without an answer rejects with its name, and `verify()` names it even when the code caught
the rejection.

```ts
beforeEach(() => {
  fake = fakeBackend({ findWikiRoot: async () => "/v", watchFile: async () => undefined });
  files = fake.useFiles({ "/v/a.md": "# A" });
});
afterEach(() => fake.verify());

it("writes the note", async () => {
  await doc.write("/v/a.md", "new");
  expect(files.get("/v/a.md")).toBe("new");
  expect(backend.writeTextFile).toHaveBeenCalledWith("/v/a.md", "new");
});
```

The fake of `src/demo/kit/` is another thing: it answers commands by their Tauri name, in the browser.
