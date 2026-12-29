# Frontend (`src/app/`)

Angular, standalone components, [signals](https://angular.dev/guide/signals) for all
state — no NgRx/RxJS store. `core/` holds framework-light services and pure logic;
`features/` holds the three UI components that make up the window.

Dependencies point from `features/` to `core/` only: no file of `core/`, specs included, imports
from `features/`, so what `core/` needs lives there (the link services and commands in `core/links/`,
`textChange` in `core/editor/`, `cellText` in `core/bases/`); components stay in `features/`.
`no-restricted-imports` of oxlint reports such an import (`.oxlintrc.json`, proved by
`src/testing/lint-probe.spec.ts`).

## Shells

`AppComponent` (`app.component.*`) is thin: it renders one shell by the shell kind (`isMobileLayout` in `core/shell/mobile-layout.ts`) and `AppOverlaysComponent` (`features/app-overlays`), and runs what the whole app needs once (notices as toasts, window title, keys, commands). `DesktopShellComponent` (`features/desktop-shell`) is `hx-app-shell` with the toolbar, the activity bar, the sidebar views, the note, the right panel with its rail and the status bar; its template has no phone branch. Under the activity bar, at the bottom left, an `hx-palette-button` (`@gravionlabs/helix-app`, #1789) with the app icon (`brand/icon.png`) opens the palette in the `>` mode on a click, Enter or Space; its name is *Command palette* and its tooltip and `aria-keyshortcuts` show the current shortcut of the `command-palette` command. The phone has no such button (the palette is in the *…* menu of the note bar). `MobileShellComponent` (`features/mobile-shell`) is the phone frame of [Phone layout](#phone-layout). `AppOverlaysComponent` holds the dialogs and overlays of both shells (composer, palette, vault and link dialogs, script and skill dialogs, link preview, plugin modals, photo inbox) and the one `hx-toast` and `hx-confirm-dialog`. The services, the `CommandRegistry` and the views (`SidebarComponent`, `SearchComponent`, `OutlineComponent`, `BacklinksComponent`, `PropertiesPanelComponent`, `ViewerComponent`, `EditorComponent`) are shared. The desktop shell and the overlays have no box of their own (`display: contents`), so their parts are rows of the column of `app-root`; the mobile shell is one box that fills it.

```mermaid
flowchart TB
    subgraph features["features/"]
        Toolbar["ToolbarComponent"]
        Sidebar["SidebarComponent"]
        Viewer["ViewerComponent"]
    end

    subgraph core["core/"]
        subgraph file["core/file"]
            Doc["DocumentService"]
            Backend["backend-*.ts (invoke wrappers by topic; backend.ts re-exports them)"]
        end
        subgraph workspace["core/workspace"]
            WS["WorkspaceService"]
            TreeModel["tree-model.ts (pure)"]
        end
        subgraph markdown["core/markdown"]
            MdSvc["MarkdownService"]
            Renderer["markdown-renderer.ts (pure)"]
            LinkResolver["link-resolver.ts (pure)"]
            Mermaid["mermaid-renderer.ts"]
        end
        Settings["core/settings\nSettingsService"]
    end

    Toolbar --> Doc & WS & Settings
    Sidebar --> WS
    Viewer --> Doc & LinkResolver & Mermaid

    Doc --> Backend
    WS --> Backend
    WS --> TreeModel
    Doc --> MdSvc
    MdSvc --> Renderer
    MdSvc --> LinkResolver
```

## The framework-free core

`core/markdown/*` (except `markdown.service.ts`) and `core/workspace/tree-model.ts`
depend on neither Angular nor Tauri — they're plain functions/classes tested with
Vitest (`*.spec.ts` next to the source), so that code could move into its own package unchanged.

## Services

| Service | State it owns | Notes |
| --- | --- | --- |
| `DocumentService` | `path`, `content`, `wikiRoot`, back/forward `history` | The document of one tab. The app-wide instance follows the shown tab of the focused pane (see [Tabs and split view](state-management.md#tabs-and-split-view)). |
| `TabsService` | panes, their tabs, the focused pane, the divider ratio | Every tab owns a `DocumentService`, `EditorService` and `OutlineService`. |
| `EpubTabsService`, `PdfTabsService`, `ReaderTabsService` | the PDFs of the open tabs (`PdfTabsService`) | Open a book or a PDF in its tab; `ReaderTabsService` picks one by the path. See [Tabs and split view](state-management.md#tabs-and-split-view). |
| `ScriptsService` | the agent scripts of the vault, running runs, the result | Wraps the four script commands; desktop only, see [agent-scripts.md](../agent-scripts.md). |
| `ScriptTriggersService` | triggered runs and their last ends, failures not opened yet, the offered files | Follows the `script-trigger` event and reads `script_trigger_offered` when `WorkspaceService.watched` moves and on every `offered` event; shows the notice, runs chosen files (`script_trigger_run_offered`), dismisses them (frontend only) and opens the review of a finished run. Desktop only, see [agent-scripts.md](../agent-scripts.md#folder-triggers). |
| `DialogService`, `OpenerService` | none | `core/dialog/`: `ask`, `open` and `save` of the dialog plugin and `openUrl` of the opener plugin, with the types of the plugins and no logic of their own. A spec provides `DialogFake` or `OpenerFake` of `src/testing/dialog-fake.ts` instead of mocking the plugin module. Below `src/app/` only these two services (and their specs) import the plugins: every other file injects them (`confirmRelink` and `BaseViews` get `DialogService` from their caller). `no-restricted-imports` of oxlint reports any other import (`.oxlintrc.json`, proved by `src/testing/lint-probe.spec.ts`). |
| `WorkspaceService` | `root`, the lazily-loaded tree (`visible` computed) | The opened folder's sidebar tree. |
| `MarkdownService` | render cache (one `MarkdownIt` instance per math on/off) | Pure `render()`, see [markdown-pipeline.md](markdown-pipeline.md). |
| `IndexService` | vault index `status`, a `revision` counter bumped on `vault-changed` and `vault-rescanned` | Listens to the `index-status`, `vault-changed` and `vault-rescanned` events. |
| `BacklinksService` | backlinks and outgoing links of the open note | Feeds the right-hand `BacklinksComponent` panel (View → Toggle Backlinks Panel, ⌘⇧B). Backlinks carry the linking line; clicking one opens the note scrolled to it. Unresolved outgoing links are marked. The section *Unlinked mentions* starts collapsed and is read when opened: the Rust index (`unlinked_mentions`) searches the other notes for the title or an alias of the note as plain text, skipping code, comments, frontmatter and existing links; the *Link* button of a mention rewrites it to `[[Title]]` (`[[Title\|text]]` when written differently) in that note (`link_mention`), and refuses when the note changed meanwhile. |
| `SearchService` | vault-wide full-text search | Feeds the left-hand `SearchComponent` panel (View → Search Vault, ⌘⇧F / Ctrl+⇧+F). Results are grouped by note with highlighted snippets; clicking a snippet opens the note at its line. Operators: `tag:#name` (also nested tags), `path:folder/`, `"exact phrase"`, `file:name`, an upper-case `OR`, a leading `-` to exclude ([syntax](../cli.md#query-syntax)); other words match as prefixes. A query of excluded terms only shows that it needs a term to look for. Above the results the panel shows `n results in m notes`; a selector sorts by relevance, name or modified time (the choice is kept in `localStorage`), the fold button of a note hides its snippets and the button in the summary folds all notes at once. The `?` button lists the operators; a click inserts one into the query. Hits carry `modified` (ms since epoch, from the index). Clicking a `#tag` in a note or the properties panel opens the search with `tag:#name`. With several roots in the window (#117) the panel searches all of them (`search_workspace`), shows the root of each hit and offers `root:name`. A newer query ends the running search; one that takes longer than 10 seconds says so in the place of the results. The Rust side is `index/search.rs` and `index/search_run.rs` (commands `search_notes`, `search_workspace`). |
| `PaletteService` | the one overlay (`hx-command-palette`, [below](#commands-and-the-command-palette)) for notes, commands, headings, tags, templates and recent vaults | The first character of the input picks the mode: no prefix finds notes and commands, `>` commands only, `@` headings of the open note, `#` tags (choosing one opens the search with `tag:#name`), `/` templates, `~` recent vaults; the empty input shows the prefixes as hints. Deleting the prefix changes the mode and keeps the overlay open. With an empty query the recently used entries lead (recent notes, recently run commands, recently inserted templates). ⌘/Ctrl+O opens it without a prefix, ⌘/Ctrl+P with `>`; the commands `insert-template` (`/`) and `open-recent` (`~`) open it in their mode. |
| `SwitcherService` | the notes and PDFs the palette finds | Notes come from the index (`notes` command, with aliases), falling back to the vault file list; PDFs come from the file list ([PDF tab](pdf.md#quick-switcher)). `core/switcher/fuzzy.ts` ranks with `hxFuzzyMatch` of Helix over file names and aliases; recently opened notes win ties and lead with an empty query. `hasNoteNamed` checks file name, path and alias; when no note has the typed name, the palette lists a **Create “…”** row, and a matching command is selected before it ([the palette](#commands-and-the-command-palette)). `recentNotes` feeds the start page. |
| `RelatedService` | notes close to the open note | Feeds `RelatedComponent`, the *Related* tab of the right panel (command *Toggle related notes panel*; the tab shares the stored backlinks flag with *Links*, so a restart reopens the panel on *Links*). The ranking is computed in the Rust index (`related_notes`, `index/read.rs::related`): per candidate note the score adds *links both ways* 100 (or *links here*, a backlink, 60; or *linked from here*, an outgoing link, 50), 15 for each note (at most 3) that links to both the open note and the candidate (*both linked from X*, `X and n more`), and 5 per shared tag (at most 5, *n shared tags*). Entries are sorted by score, then path, and limited to 50; targets that are no note are skipped. Each entry shows its reasons, strongest first; hover shows the link preview, a click opens the note (⌘/Ctrl: new tab). |
| `OutlineService` | headings of the open note, `topLine` of the viewer or editor, the editor's live text | Feeds the right-hand `OutlineComponent`, the *Outline* tab of the right panel next to the *Links* tab (the toggle commands select their tab, and toggling the open tab closes the panel; the tab is kept in the vault state as the outline or backlinks visibility) (View → Toggle Outline Panel, ⌘⇧L). Headings are the ATX headings outside frontmatter and fenced code (`core/outline/outline-core.ts`), nested by level. A click scrolls the viewer (through `DocumentService.pendingLine`) or the editor (`EditorHandle.scrollToLine`). The viewer and the editor report their first visible line on scroll, which highlights the current heading; the editor also reports its text while typing, so the panel follows before the note is saved. Setext headings (underlined) are not listed. The outline folds: the buttons H1, H2, H3 and All fold to a level or expand everything, and a heading with children has its own fold button; while a folded heading hides the current one, it is marked instead. The folds belong to the note. The right panel shows one view at a time, switched through a right rail (`hx-activity-bar` at the panel's right edge, label *Note panel*; the views come from `PanelStateService.views`: Outline, Properties, Links, Related, and Result while a script has one; a PDF offers the outline only). The right panel is resized by the [splitter](#splitters) on its left edge (`PanelResizerComponent`, arrow keys, Home/End); the width is `SettingsService.panelWidth`, kept in the vault state, and limited so the note keeps 320px (`core/panel/panel-width.ts`). In a window too narrow for both, the panel overlays the note. |
| `PropertiesPanelComponent` | the *Properties* tab of the right panel, next to Outline, Links and Related | Command *Show properties panel* (needs an open note, works outside a vault). It lists the properties of the note in the active tab with `PropertiesComponent` in its sidebar mode (`sidebarPanel`; the inputs of the in-document block are reused): text, list and tag chips, number, checkbox and date, whatever the display setting says. It reads `OutlineService.editorText` (the live text of the editor) before `DocumentService.content`, so unsaved edits show. A change goes through `editFrontmatter` (`properties-edit.ts`, `frontmatter-edit.ts`) on the whole note text: into the editor with `EditorHandle.applyText` as one undoable change (`core/editor/text-change.ts` keeps it to the differing lines), or into the file with `DocumentService.write` when the note is not being edited. Add, rename, remove and reorder (the buttons *Move property up/down*, `PropertyEdit` kind `move`: the lines of a property swap with those of its neighbour). A note without frontmatter shows *No properties* and *Add property*, which creates the frontmatter; invalid frontmatter shows the warning and no inputs. For an agent script it passes the validation problems of `ScriptsService` (`scriptIssues`), and `ScriptPropertiesComponent` edits the known keys ([agent-scripts.md](../agent-scripts.md#create-and-edit-scripts)). |
| `ScriptsListComponent` | the *Scripts* view of the sidebar, desktop only | The rows of `ScriptsService.scripts` with the state of the folder trigger, the last triggered run (*Review changes*), *Run* (`start`) and *Edit* (`edit`); `+` and the command *New agent script* open `ScriptNameDialogComponent` (`create`). See [agent-scripts.md](../agent-scripts.md#create-and-edit-scripts). |
| `SettingsService` | theme, math toggle, the reading width limit (*Limit reading width*, on by default; off, `AppearanceService` sets `--nixe-content-width: none` on `<html>`, so reading view, live preview and source mode use the width of the pane), sidebar width/visibility, backlinks and outline panel visibility, last folder, recent vaults and their saved state | Persisted to `localStorage`. |

### Properties panel

`PropertiesComponent` sits above the note in the viewer and edits the frontmatter in place: one control per type (text, number, checkbox, date, list), chip inputs for `tags` and `aliases` that complete from the index (`tags` and `notes` commands), which write the other items back as stored (a number stays a number, its line and comment stay; a list with a mapping or a list item is shown read-only), and add, rename and remove of properties. A change goes through `editFrontmatter` (`core/markdown/frontmatter-edit.ts`), which edits only the lines of the changed key, so key order, comments and the formatting of the other keys stay as they are, and then through `DocumentService.writeOver`: it writes only over the text the edit was made from, so a change made on disk meanwhile stays, the note shows it and a notice asks to make the edit again (#1665). A note without frontmatter gets one with the first property added; a frontmatter that is not valid YAML is shown as an error and not edited. The component also draws the frontmatter in the live preview (`sourceText` input: it then hands a change to the editor instead of writing the note, see `docs/frontend/editor.md`). *Properties in document* defaults to Folded.

### Task checkboxes

A click on a task checkbox in the reading view writes `- [ ]` / `- [x]` to the file: the renderer gives every task item its source line (`data-line`), the viewer enables the checkboxes and `setTaskState` (`core/markdown/task-toggle.ts`) changes only that one character, then `DocumentService.writeOver` saves it atomically over the text the toggle was made from (#1665): when the note changed on disk meanwhile (a relink, a replace, a pulled version) nothing is written, the checkbox flips back, the note shows the text on disk (an open editor reloads or shows the conflict bar) and a notice asks to toggle again. The viewer skips the re-render that follows its own write, so nothing jumps or reloads. Other markers such as `- [/]` are never touched. A checkbox inside an embed (`![[Note]]`, a heading or a block) writes to the embedded note: the expander records its file and the line offset of the shown part on `.embed-body`. Piped stdin content stays read-only.

A click on an image in the reading view opens it in the zoom dialog that Mermaid diagrams use (buttons, wheel zoom, drag to pan, Escape closes). The image is sized by `width`/`height`, never by a transform, so an SVG is drawn again at every zoom level and stays sharp. `decorateImages` (`core/markdown/image-zoom.ts`) makes images outside links focusable (Enter opens) and the stylesheet gives them a zoom-in cursor. An image inside a link follows the link; its dialog is in the context menu (*Open image*). For a local image the dialog also offers *Open with default app* and *Reveal in Finder/Explorer* (the file path is recovered from the asset URL by `assetFilePath`).

See [state-management.md](state-management.md) for how these interact when the user
clicks a link or expands a tree node.

## Right rail

The rail of the right panel (`.panel-rail`) is an `hx-activity-bar` in `slot="activity-end"` of `hx-app-shell`, so it stays while the panel is closed. `PanelStateService.views` lists its views (without an open note or PDF only a script *Result*) and `showRail` hides it when there is none. A click calls `selectPanel` of the shell, bound to the shown view (`panelTab`) and `showPanel`: it opens the panel, switches, or closes it on the shown view. The state is written back through `SettingsService.showPanelTab` and `closePanel`, so open or closed and *Outline* or *Links* are remembered per vault. The arrow keys move in the rail, *Focus panel* (⌘⇧I) opens the panel and focuses its icon, Escape returns to the note. The toolbar has no buttons for the panel; the commands, shortcuts and palette entries remain. The phone layout has no rail.

## Splitters

Every resizable area has the Helix splitter (`hx-splitter`): a gutter of 8px with a line on each side and a grip of three squares, which shows on hover, keyboard focus and while dragging. It is a `role="separator"`: drag it, or use the arrow keys along its axis (Shift for a step four times as large), Home and End. The component that uses it gives the size, the limits and the stored value.

| Area | Where | Size, limits |
|---|---|---|
| Right panel | `features/panel-resizer` | `core/panel/panel-width.ts`, stored in px |
| Table of contents of a book, navigation of the links | `features/panel-resizer` with `side="left"` | `core/panel/panel-width.ts`, stored in px |
| Terminal panel | `terminal-panel.component` | `core/terminal/terminal-height.ts`, stored in px |
| Two panes side by side | `workspace.component` | `MIN_RATIO` to `MAX_RATIO` (`core/tabs/layout.ts`), 2% per arrow key, stored as a ratio |

The sidebar has the splitter of `hx-app-shell`; its two lines are hidden (`src/styles.scss`), because it fills the gap of the frame.

## Commands and the command palette

Every action of the app is a `Command` (`id`, `title`, optional `shortcut`, optional `when`
condition) in the `CommandRegistry` (`src/app/core/commands/`). `AppComponent` registers the
built-in ones. The native menu only emits a command id (`menu` event), the webview key handler
runs the commands that declare `keys`, and the palette lists the commands whose `when` holds, with
their shortcuts. Plugins register into the same registry.

The overlay is `hx-command-palette` of `@gravionlabs/helix-app`, placed once in `AppOverlaysComponent`.
`PaletteService` registers one mode per prefix with `HxPaletteRegistry` (`core/commands/palette-modes.ts`
turns its lists into rows, texts and key hints; `filter: false`, Nixe ranks itself), so the mode without a
prefix replaces the commands mode of Helix, and with it Helix's own list of recently run commands.
A second step of a command registers its choices as the only mode, so a prefix is plain text there.
Enter or a click closes the overlay and runs the row, with Mod for a new tab or the *New link* dialog; a
failure is shown as a toast. `features/palette/palette-overlay.directive.ts` adds what Helix has no option
for: the first choice is selected (below; it reads the quick pick that Helix keeps private), and on the
phone layout `--h-command-palette-max-height` leaves room for the on-screen keyboard. The list follows the
input 100 ms after the last key. The foot shows the key hints of the mode, and the notice that more notes
match. It opens without a prefix with the quick
switcher (⌘/Ctrl+O): with an empty input it lists the
notes (recent ones first); with a text it lists **Notes** and **Commands** under their headings. The
first character of the input picks a mode instead: `>` commands only (⌘/Ctrl+P), `@` headings of
the open note, `#` tags, `/` templates, `~` recent vaults; a command may open a second step that lists
its choices. A mode with nothing to list says why. `core/commands/palette-search.ts` makes the list:

- All modes match with `hxFuzzyMatch` of Helix: initials, any order of the words, upper or lower
  case. A `scattered` match (letters spread over the text) is listed only when nothing matches better.
- Commands rank by their title first and by group and title after that, so `>git` finds the group
  *Git*. With an empty `>` query the recently run ones lead, the rest follows by group.
- Notes match by file name and alias (ties: recently opened, then path); `root:name` limits them to a
  workspace root and lists no commands. The notes end with **Create “…”** when no note has the typed
  file name, path or alias, and a URL is offered as **Save as link** first.
- The selected row is the first real match: *Create note* and scattered matches give way to a later
  note or command that matches.
- The list follows the input 100 ms after the last key (`SEARCH_PAUSE_MS`); Enter and the arrow keys
  first bring it up to the typed text.

The overlay sits at the top of the window, so its top edge does not move while typing. It is at most
60% of the window height and shrinks to its content with few results. Only the list scrolls: the search
field and the key hints stay. With an empty `>` query the heading of the group in view sticks to the
top of the list. The arrow keys, also when they wrap around, scroll the selected row into view below
that heading, a changed query shows the list from its top, and the input names the selected option
(`aria-activedescendant`). In the phone layout the list instead leaves room for the on-screen keyboard
(`100dvh` minus the rest of the palette).

A command may have an `icon` (the `d` of a path in a 24×24 view box, drawn as a stroke) and, when it
has a state, `active()`. The buttons at the end of the toolbar are commands, chosen by the user (see
[Toolbar buttons](#toolbar-buttons)); by default `bookmark-note` | `new-note`, `daily-note` |
`toggle-terminal`, three groups parted by a vertical `hx-divider` (#1553). A divider also stands after the view
modes, so the end of the bar reads *Live preview · Reading · Source* | *Properties · Bookmark* | *New note · Daily
note* | *Terminal · …*. A button takes the title of its command as accessible name and, with the
shortcut (also the user's own), as tooltip; it is disabled while `when` does not hold, and a command
with `active` has `aria-pressed` (the bookmark star is also filled). The terminal toggle is only
there while the terminal is available. The *More actions* (…) button at the end opens a menu of
`TOOLBAR_MENU`, groups separated by lines: new link, base and folder; export as HTML and PDF and
print; note history; split to the right; extract and merge; reveal in the file tree; undo the last
vault operation. The menu is built when it opens; an entry whose `when` does not hold is disabled.

Command buttons that do not fit move into the menu as its first group, in toolbar order, the last of
the list first (order and what stays: [STYLEGUIDE](../STYLEGUIDE.md#panel-layout)). A `ResizeObserver`
on the toolbar and on the controls it measures (they can grow while the bar keeps its size, as with the
phone sizes) measures the room left beside the fixed controls and 12 characters of the note name;
`visibleCount` (`features/toolbar/toolbar-commands.ts`) counts the buttons that fit; a separator counts with the
button after it, so it leaves with that button and never stays behind alone. A focused button
that leaves hands the focus to *More actions*.

### Toolbar buttons

Settings → Appearance → *Toolbar* lists the buttons in their order, each with *Move up*, *Move down*
and *Remove*, and below them the other commands that have an `icon`, with *Add* (a new button goes to
the end), and *Separator*, which can be added as often as wanted and is moved and removed like a button. *Reset* restores the default; a toast offers *Undo*, which brings the previous buttons back. The toolbar follows at once. The choice is `toolbarCommands`
(command ids, `DEFAULT_TOOLBAR_COMMANDS` in `core/settings/settings-core.ts`) in `settings.json` of
the app config directory: the same in every vault, nothing is written into the vault. An id without a
command, or without an icon, is not shown but stays stored, so the button of a command that returns
comes back; a duplicate counts once and an empty list stays empty. A separator is the entry `"|"`
(`TOOLBAR_SEPARATOR`): separators in a row show as one, one at the end shows none, and one at the start parts the
list from *Properties*. A stored list equal to the default before #1553 (`new-note`, `daily-note`, `bookmark-note`,
`toggle-terminal`) is read as the new default; a changed one keeps its order. `toolbarGroups`
(`core/settings/toolbar-core.ts`) gives the shown commands, each with whether a separator stands before it;
`toolbarEntries` gives the rows of the setting. The terminal toggle still shows only while
the terminal is available. The phone layout has no such buttons.

Default shortcuts of the daily views (`shortcut` and `keys`, handled by the webview, no item of the native menu): New link `Mod+Alt+N`, Show links `Mod+Alt+L`, Show bases `Mod+Alt+B`, Show bookmarks `Mod+Alt+M`, Reference the note in the terminal `Mod+Alt+R` ([terminal.md](terminal.md#note-reference)); New base has none. No default key is used by two commands (a test over all registered commands fails otherwise): Print keeps `Mod+Alt+P`, Toggle reading view `Mod+Alt+E`, Filter file tree `Mod+Alt+F`; Toggle properties has none, and Settings → Shortcuts can give it one. The palette, the tooltips of the activity bar and Settings → Shortcuts show them. With `Mod+Alt` an AltGr letter (AltGr+M on a German keyboard) runs the command and types nothing.

Every command can get a shortcut of the user's choice (Settings → Shortcuts). `ShortcutService`
(`core/commands/shortcut.service.ts`) records a key press (`bindingFromEvent` in `shortcuts-core.ts`
normalizes it: `Mod` is ⌘ on macOS and Ctrl elsewhere, ⌥ letters are read from the physical key),
shows conflicts before saving and stores only the differences from the defaults as `shortcuts` in
`settings.json` of the app config directory, never in the vault. The overrides replace the `keys`
of the webview key handler (`CommandRegistry.overrides`) and are sent to the native menu
(`set_menu_shortcuts`), so the menu shows the changed shortcuts. While a shortcut is recorded the
menu accelerators are off, so the pressed keys do not run commands.

## Note history

The sidebar view `history` (needs a Git vault; command `note-history`) lists the commits that touched the open note, the uncommitted state first (`HistoryService`, `features/history`). Older commits load in pages of 50 when the list is scrolled to its end. The side panel renders no diff: a click on a version opens the compare view in the main area (`CompareService`, see `features/compare`) with this version against the one before it (the uncommitted state against HEAD). The context menu has `Compare with current version` and `Compare with…` (the next click on a version is the second one; `Cancel` leaves the pick). `core/git/line-diff.ts` computes the line-based diff with word-level highlighting for paired lines; the compare view has a source mode (the diff) and a rendered mode (both versions rendered side by side).

The header shows the note title with its folder small below it. The timeline is grouped by day (`Now` for the uncommitted state, then Today, Yesterday, the weekday within the last week, then the date); a row shows a relative time (the exact time as tooltip) and the author only when the loaded commits have more than one. An automatic backup shows as `Automatic save`, a vault operation as an icon and a plain sentence (`timeline-format.ts`). Each commit row offers, as hover actions and in its context menu, `Restore this version`, which opens the compare view (current against the version) with a `Restore` button and the note *The current version stays in the history*. `Restore` calls `git_restore_note`: the open state of the note is committed first, then the version is written and committed as one operation commit; the history is never rewritten. A toast offers `Undo` (`undo_vault_operation`) and the compare tab closes. `Copy content` puts the selected text on the clipboard, else the whole version. Below the timeline, the collapsible `Trash` lists the notes the last 50 commits deleted (`git_deleted_notes`) as note rows with `deleted 3 weeks ago`; a filter field narrows it by title and folder, and `The trash is empty` shows without entries. A click on a row opens its last content in the compare view with a `Restore` button; `Restore` (also on the row) recreates the note with that content, opens it and refuses when a file of that name exists. While no note is open, `Recently changed` lists the notes the last 200 commits changed (`git_recent_notes`, at most 30; title, folder, relative time); a click opens the note and its history. `No versions yet` shows when there are none.

### Changes since the last sync

`git_vault_sync` reports `pulledFrom`, the commit HEAD was at before a pull that brought changes. `GitService.lastPull` keeps it and `ChangesService` lists the notes between that commit and HEAD (`git_changes_between`). The status bar then offers `n notes changed`, which opens the Git view; its `Changes since` section lists the changed, added and deleted notes with a line diff each (`ChangesComponent`) and switches the range, in a dropdown, to last sync, yesterday or last week (`git_rev_at`, 24 hours or 7 days ago) or a version picked from the vault log (`git_vault_log`: date, message, author; no commit id). The range and the picked version are kept for the session. An empty range says `Nothing changed since …`. The notes of the last pull carry a dot in the file tree until they are opened. All of this lives in memory only: a restart forgets the last pull.

### Shared blocks of the side panels

The Git view (`GitComponent`) is the plain-language panel: a header with the state in one sentence (`syncSummary`: "Everything is synced · 5 minutes ago", "3 changes not saved yet", "2 versions to send, 1 to receive"), a `Sync now` button, the branch small and ahead/behind only as tooltip. `Changes` lists the open changes; a click opens the compare view (saved version against now), the hover action `Open` (an icon button) opens the note and `Discard changes` takes its changes back (a conflicted note of an unfinished merge has a conflict mark and no `Discard changes`, [vault-git.md](../vault-git.md#an-unfinished-merge-cherry-pick-or-revert)). The save box has one optional field and the button `Save and sync` (`GitService.saveAndSync`: saves when there are changes, then syncs; `Save` only, when `GitStatus.hasRemote` is false). `Review` shows only while a suggestion waits. A failed sync shows `explainSyncError` (what happened and what to do); the raw text is under `Details` (`SyncState.detail`). A vault without a repository shows "This vault is not connected to Git yet" with a button that opens the settings. Author, automatic sync and the access token live on the settings page `Sync` (group `Sync & Tools`; the token is the `custom` item `git-token`); the panel only shows a one-line notice with the link `Open sync settings` when the token is missing or rejected, or while a running sync waits for one.

Git, Changes, Review and History are built from the blocks in `src/app/shared/panel/`: `PanelSectionComponent` (a collapsible section with title, count and `panelActions`; its button carries `aria-expanded`, and with a `storageKey` the open state is kept in `localStorage` under `nixe.panel-section.<key>`), `NoteRowComponent` (title without `.md`, folder dimmed behind it, the path as tooltip, `rowActions` that show on hover and on keyboard focus), `StatusIconComponent` (New, Changed, Deleted, Renamed with tooltip) and `EmptyStateComponent` (text and an optional action). The components use `@Input`/`@Output` and `styles`, because the specs compile with JIT and without the Angular transform for signal inputs and `styleUrl`.

### Review of agent branches

`ReviewService` lists the suggestions (branches) that wait for review (`git_review_branches`): local and remote branches named with the setting `reviewBranchPrefix` (Settings > Sync & Tools > Sync, default `claude/`; empty turns it off) that are ahead of the working branch. It reads again when the Git status, the index or the prefix changes, so a sync that fetches a new branch shows it. The status bar offers `n suggestions to review`, which opens the Git view; its `Suggestions` section (`ReviewComponent`) shows a card per suggestion with who, when, the number of changed notes and the messages; the branch name is only the tooltip. A click opens the review in a tab of the main area (`ReviewTabComponent`, view `review`, not stored with the layout; one such tab, it takes the suggestion that is opened). The tab lists the notes against the merge base with HEAD (`git_review_changes`) and shows the first one; a note shows the diff of the history view, source or rendered. The *Sections* view lists the blocks of changed lines (`git_review_hunks`); every note and every section is accepted or rejected, and an accepted section can be edited first and the edit undone. The decisions are saved per branch and tip (`git_review_state_save`), so an unfinished review survives a restart. *Finish review* asks (*Take over n notes and remove the suggestion*), then commits the accepted changes (`git_review_finish`), deletes the branch locally and on the remote and closes the tab; notes that conflict with changes made in the vault since are shown as *Your version* and *Suggested version* with *Keep mine* and *Use suggestion* and need a decision. The convention for the agent is in [`docs/ai-review.md`](../ai-review.md).

While a note is edited, the status bar shows its words and characters, or those of the selection (`EditorService.stats`, `countText` in `core/editor/text-stats.ts`). Frontmatter, `<!-- -->` and `%% %%` comments and fenced code blocks do not count; the title attribute shows the reading time at 200 words a minute. The editor recounts 150 ms after the last change or selection change.

With a vault and an open note the status bar shows `n backlinks` (`BacklinksService.backlinks`); a click opens the Links tab of the right panel. The bar reads the lists itself (the panel only while it is mounted) and again whenever the index changes.

In a window too narrow for all items of the status bar, both of its groups shrink alike and the items with a text end in an ellipsis; the zoom, the version and the icon buttons keep their width. The styles are in `StatusBarComponent`, over those of Helix (#1909).

## Phone layout

On iOS and in a window narrower than 600 px (`MOBILE_BREAKPOINT`, `isMobileLayout` in `core/shell/mobile-layout.ts`) `app.component` renders `MobileShellComponent` (`features/mobile-shell`) instead of the desktop shell. It is `hx-mobile-shell` (`@gravionlabs/helix-app/workbench`) with `[bottomBar]="false"` (#1411). Its top bar holds the menu button with the app's own icon (`menu-icon` slot), which opens the drawer, the note title (`title` slot, centered in the room between the controls, with a tooltip when cut off), and in the `end` slot the sync state of a Git vault (below) and, in a vault, a camera button that runs *Photo to inbox* (`photo-to-inbox`, #1407). The drawer (`features/mobile-drawer`) has the vault at the top, a segmented control of the sections (Files, Search, Bookmarks, Tasks, Tags, Bases and, under Git, Git and Note history) with one section at a time, and a footer. Its commands are rows of `hx-grouped-list`s of `@gravionlabs/helix-app` with icons (#1460), each list one tab stop with the arrow keys between its rows: at the top the group of the vault (a tap unfolds the group with the other vaults, *Clone vault*, *Open file* and, off iOS, *Open folder*), in the footer the groups sync and app. The value of the *Sync* row is the result of the last sync; a failed one is also written in full under the row, and every result is announced. The settings (`open-settings`, also from the footer of the drawer) are a full-screen page (#1407): the settings tab fills the screen in one column (#1442: `SettingsComponent` sets `narrow` on `hx-settings-view` below the mobile shell, which it reads from `MobileShellService.active`, set by the shell while it lives). It starts with the list of pages; a tap opens a page over the full width, a link to a page (the sync settings, the locations) opens that page at once, and a window that narrows while the settings show keeps the open page. The top bar shows back in the `start` slot (on a page it returns to the list, on the list it closes the tab and the one before shows again) and the title of the open page, on the list "Settings", with no menu button (`[menuButton]="false"`), sync icon or camera, and the note bar is left out. The log (*Show log* under Settings › About, #2013) is a full-screen page in the same way: back in the top bar, which closes its tab, the title "Log", and no menu button, sync icon, camera or note bar; its header leaves out its own title and grows with its buttons (*Refresh*, *Copy last 500 lines*; no *Reveal folder*). The list of the settings pages is the grouped list of the narrow `hx-settings-view`, with the large title of the shell (`largeTitle`, only there): the shell then scrolls the list, so the title scrolls away into the top bar. A swipe from the left edge goes back like the back button (`edgeSwipe` with the same `back()`: page, list, closed); it is on only in the settings and the log, where the edge therefore does not open the drawer (the `swipeOpens` input of `app-mobile-drawer`). On Android the system back (button or gesture, #1531) does the first that applies: close the drawer; close the note sheet, the sync sheet or the tab overview; go back in the settings (page, list, closed) or close the log; show the previous note; end the app ([android.md](../android.md#back)). LaTeX and the theme are settings there (Editor, Appearance), not drawer actions; Settings › About shows the version and no update notice (the update notice is only in the status bar of the desktop shell, so none shows on iOS); `features/note-bar` (#1404), in the `bottom` slot of the shell, is a pill that floats centered above the bottom safe area, over the end of the note (above the terminal panel, when there is one): back, the view mode as a segmented control (reading, live preview, source; hidden on a PDF or book tab, disabled like the toolbar's), *Aa*, the note button (only on a note; it opens the note sheet), the tab count (it opens the tab overview, below) and *…*. *Aa* opens a popover with zoom out, the level (a tap resets it) and zoom in; they run the commands `zoom-*`, so on a PDF tab they change that PDF. *…* holds the command palette (the only way to it without a keyboard, #1624), forward, bookmark, find (while the note is edited the search of the editor; the menu then closes without taking the focus back to its button, #1870), rename (a dialog) and the HTML and PDF export. The bar writes the room it takes into `--nixe-note-bar-space` (`core/shell/note-bar-space.ts`): the editor and the reading view add it to their bottom padding, and the shell pads the other views by it, so no last line is covered. From a width of 360 px all of it is in one row (#1858: the view modes are as narrow as the other buttons, 44 px, and near that width the bar gives up its side padding); on a narrower window it wraps into rows instead of cutting a button off. It gets out of the way (#1405): scrolling the note (the editor or the reading view, any scroll container in the box of the note, the bar's `region` input) down by more than 24 px (`HIDE_SCROLL`) slides it below the bottom edge, scrolling up, reaching the end of the note, a tap on the reading view or opening another note brings it back; a box that only scrolls sideways (a wide code block, table or diagram) does not count, and the scroll position is clamped to the note, so the iOS rubber band at the top or the end moves nothing; while its zoom popover, its menu, the rename dialog, the drawer, the note sheet or the tab overview is open it stays. With `prefers-reduced-motion` it fades instead of sliding. While the on-screen keyboard is open it is hidden: `KeyboardService` (`core/shell/keyboard.service.ts`, signals `open` and `inset`) reads the keyboard from `window.visualViewport` (`resize` and `scroll`): it is open while the visual viewport is more than 100 px (`KEYBOARD_THRESHOLD`) lower than `innerHeight`, and `inset` is the height it covers. WKWebView ignores `interactive-widget=resizes-content` and `env(keyboard-inset-height)`, so the visual viewport is the only source on iOS; `index.html` does not set `interactive-widget=resizes-content`, because in Chromium it would shrink `innerHeight` with the keyboard and hide it from this measure. The hamburger button opens a drawer (#152, #1407) that slides in from the left over the note: the drawer of `hx-mobile-shell`, with `features/mobile-drawer` in its `drawer` slot and `MobileDrawerService.visible` bound to `drawerOpen`. At the top is the vault: a tap unfolds the other vaults (on iOS those in Documents, elsewhere the recent vaults; a tap opens one), *Clone vault*, *Open file* and *Open folder* (not on iOS). Below, in a vault, a segmented control (`hx-select-button`) of icons (accessible names and tooltips *Files*, *Search*, *Bookmarks*, *Tasks*, *Tags*, *Bases*, *Git*, *Note history*; the last two only in a vault under Git) shows one section at a time (`MobileDrawerService.section`, kept for the next time the drawer opens): Files is the file tree (`app-sidebar`), the others are the views of the desktop sidebar (`app-search`, `app-bookmarks`, `app-tasks`, `app-tags`, `app-bases`, `app-git`, `app-history`; #1624, #2107). While the phone frame shows the app, `ShellService.show` of one of these views, so its command in the palette too, opens the drawer with that section. Outside a vault it shows the file tree only. The footer holds *Sync* with the result of the last sync (in a vault with a Git repository) and *Settings*. The mobile shell has no status bar, activity bar, sidebar, right panel or rail, so the note uses the full width. The drawer closes when a note or a view opens (`DocumentService.path` or the view of the active tab changes, such as a comparison of versions or the settings), on a tap on the mask and on a swipe to the left; a swipe to the right from the left edge opens it (`swipeAction` in `core/shell/mobile-drawer.service.ts`), but not over the note sheet or the sync sheet. The quick switcher is at most as wide as the window and its list shrinks with the dynamic viewport, so it stays usable with the on-screen keyboard. `hx-mobile-shell` keeps the top bar, the content, the bottom slot and the drawer clear of the safe areas, also left and right in landscape (`app.component` keeps the host class `mobile`). The desktop layout is unchanged.

The phone shows one note at a time (#1409): `app-mobile-shell` renders `app-workspace` with `single`, which shows the active tab of the focused pane only, with no tab bar and no splitter. `TabsService` keeps its state, so a split and the tabs stored by the desktop shell stay stored; the split commands (`split-right`, `unsplit`, `focus-other-pane`) are not offered. Back and forward follow the notes across the hidden tabs: an edited note keeps its tab, so the next note may open in another one, and `features/workspace/note-trail.ts` then gives that tab the back list of the one shown before (it waits for `DocumentService.loading`).

The note sheet (#1406, `features/note-sheet`, `NoteSheetService`) is an `hx-drawer` from the bottom, 70% of the dynamic viewport height, with a segmented control *Outline | Links | Properties* that stays while the view scrolls. It shows one view at a time, the components of the desktop's right panel (`app-outline`, `app-backlinks`, `app-properties-panel`), and remembers the view. Its footer holds the words and the reading time (`countText` of the editor's text, or of the file) and, with a ready vault index, the number of backlinks. A tap on a heading (`OutlineComponent.jumped`) scrolls the note and closes it; so do another note that opens, the mask, *Escape* and its close button. The focus then returns to the note button, and the note bar stays shown until the note is touched or wheeled, or the focus leaves the bar, so the scroll of the jump does not hide it.

The tab overview (#1667, `features/tab-overview`, `TabOverviewService`) is an `hx-drawer` from the bottom like the note sheet. The phone has no tab bar, so the tab count of the note bar (the tabs of every pane, in a small square) opens it. It is an `hx-list` with one row per tab of every pane: the title of the tab (`tabTitle` of `features/workspace/tab-title.ts`, the one of the desktop tab bar) and its type (`tabKind`: note, empty, or the name of its view); the shown tab is `current`. A tap on a row shows that tab (`TabsService.activate`) and closes the sheet. The close action of a row (`hxListRowAction`) and *Close all* in the footer go through `core/tabs/close-all-saved.ts`: the text of the editor (and the YAML of a base) is written first (`editor.settling`, `handle.flush()`, `BaseSourceService.flush()`), and a tab that still holds unsaved text (a failed write, a conflict) stays open, with a toast. *Close all* then closes every tab of every pane, the last pane keeping one empty tab, and closes the sheet. When the sheet closes, the focus returns to the tab count.

Margins of a note (#1401): `:root.nixe-mobile` overrides the content tokens, so live preview, source mode and reading view have 16 px on each side and, from about 700 px on, a centered column of at most 46rem. The padding is `16px`, not `--h-space-4`: the root font size is the UI font size (14 px). The fold gutter of the editor lies in the left padding. In the reading view the unzoomed wrapper `.note-page` holds the side padding and the width, so they stay the same at every zoom. The safe areas come on top, from `hx-mobile-shell`. `--helix-panel-gap: 0` removes the frame of `hx-app-shell`. A book keeps its margins (`--nixe-book-padding-x`).

The sync state (#1408, `features/sync-indicator`): in a Git vault the top bar holds `app-sync-indicator`, an icon button whose accessible name is the state (`SyncStateService`, from `GitService.status` and `syncState` as the status bar reads them, and `WorkspaceService.vaultFiles`): *Syncing…*; else *Conflict* while a conflict copy lies next to its note; else *Sync failed* after a failed sync; else *Local changes* (unsaved changes, or versions to send or receive); else *Up to date*. A tap opens `app-sync-sheet` (`SyncSheetService`), an `hx-drawer` from the bottom with the state, the last sync of the session, *Sync now* (`GitService.sync`, disabled without a remote), the error of a failed sync, the way to the sync settings while a token is missing or rejected, and the notes of the last pull (`ChangesService.pulled`); a tap on one opens it and closes the sheet, a deleted note is disabled. The settings page has no icon. Auto sync (`AutoSyncService`) is not touched.

![A note on the phone](../../site/public/screenshots/phone-editor-light.png)

![The drawer on the phone](../../site/public/screenshots/phone-drawer-light.png)

![The settings on the phone](../../site/public/screenshots/phone-settings-light.png)

![The note sheet on the phone](../../site/public/screenshots/phone-note-sheet-light.png)

![The tab overview on the phone](../../site/public/screenshots/phone-tab-overview-light.png)

## Inbox images and the image tab

The file tree lists notes, books, PDFs and bases (`src-tauri/src/tree.rs`), and in the inbox folder
also images. `WorkspaceService` names that folder to the `list_dir` command (`inbox`: the vault root
and the folder): the folder of the role `inbox`, which `FolderRolesService` writes to
`WorkspaceService.inboxRole`, else `Inbox`. The core lists that folder whenever it exists, also empty
or with images only, together with the folders leading to it, unless a hidden-file pattern matches its
name. A change of the role reads the tree again. Images elsewhere, sub folders of the inbox included,
stay out.

An image path (`isImagePath`, `core/markdown/paths.ts`) opens through `TabsService.openImage`, also from
`openPreview`, `openPinned` and `openInNewTab`: one tab per file with the view `image`
(`ImageViewComponent`, `features/image-view`), titled with the file name, showing the file through its
asset URL, scaled down to the width of the pane. The layout stores it as `view: "image"` with `image`
and no `path`, so a build without the view restores an empty tab. A restored tab whose file is gone says
so and offers *Close*; a rename or move takes the tab along.

## Start page

`StartComponent` (`features/start`) is the page of the empty tab, in the shell while there is only one empty tab and in the pane of every other empty tab. Without a vault it shows Open folder, New vault, Clone vault, Open file and the recent vaults (on iOS Clone vault, Open file and the vaults in Documents, see [../ios.md](../ios.md#first-start)); in a vault it shows the daily note, New note, Quick switcher and New link (`new-link`, the dialog opens with a URL from the clipboard), each with its current shortcut (`ShortcutService.display`), and the recently opened notes. The actions run commands of the `CommandRegistry`; the palette lists the other shortcuts.

The conflict bar (`ConflictBarComponent`, #242) above a note with a sync conflict offers *Merge* next to *Keep this one* and *Keep the other*. *Merge* (`ConflictMergeComponent`, an `hx-dialog`) shows both versions as shared lines and hunks marked like the review's hunk view; each hunk is taken from this note, the other one or both, and the result can be edited. *Save* writes the original, moves the copy to `.trash/` (which clears the conflict mark) and opens the original; *Cancel* changes nothing. No new command: it uses `write_text_file` and `resolve_conflict`.

The controls of the viewer (find bar, zoom dialog), toolbar, terminal tabs, Vault health, log, start page, compare view, editor and pane bars and the shared panel blocks are Helix primitives (`hx-button`, `hx-input`, `hx-select-button` for the compare mode, `hx-list` rows in Vault health); a toggle is `outlined` while on. `src/app/helix-controls.spec.ts` fails on a raw control in these templates and on a directive its component does not import.
