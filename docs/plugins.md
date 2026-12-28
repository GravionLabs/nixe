# Plugins

The settings list the plugins of the vault, add one from a folder, enable them and remove them
([The plugin list](#the-plugin-list)). The enabled
ones run while their vault is open, in the desktop app ([When plugins run](#when-plugins-run)).

## The plugin list

**Settings → Vault → Plugins** (#910) lists the folders of `.nixe/plugins/<id>/`. Every plugin is disabled.
Enabling asks first, with the warning that a plugin runs with the full access of the app; disabling does not ask.

A folder is listed with its error and cannot be enabled when it is a link, when its `manifest.json` is missing,
unreadable or no valid manifest (see [Loading](#loading)), when the `id` in it is not the name of the folder, or
when `main.js` is missing or it or `styles.css` is no regular file or larger than 32 MiB. Hidden folders are not
listed.

The enabled ids are in `.nixe/local/plugins.json` (`{ "enabled": ["<id>"] }`). In a Git repository, enabling adds
`.nixe/local/` to `.gitignore` when Git does not ignore it yet. A vault can still bring the file along (committed,
or copied by another sync), so it alone enables nothing: an id counts only when `plugins-confirmed.json` in the app
data directory of this machine lists it for the path of the vault too. On a second machine, in another clone and
after `.nixe/local/` was deleted, a plugin is disabled.

The confirmation holds only for the code it was given for (#1617). `plugins-confirmed.json` stores, per vault path
and id, a SHA-256 over `manifest.json`, `main.js` and `styles.css` (when present; each file with its name and length,
so bytes cannot shift from one file to another). A plugin whose files no longer have that hash, for example after a
Git pull, is not enabled: the list shows it switched off with "Changed since you enabled it", and switching it on asks
again, with a warning that names the change. It stays in `.nixe/local/plugins.json` until then. The list sends the
hash it read along with the answer: when the files changed between the list and the answer, the core refuses to
enable the plugin. An entry of the format before #1617 (a list of ids, without hash) counts as changed.

```json
{ "vaults": { "/path/of/the/vault": { "<id>": "<sha-256, hex>" } } }
```

The core reads and writes the state (`src-tauri/src/plugins.rs`); `plugin-discovery.ts` validates the manifest and
`PluginState` (`plugin-state.ts`) asks and keeps the list, both in `src/app/core/plugins/`.

## Adding a plugin

**Add plugin…** below the list (desktop only, also with an empty list; #1947) opens the folder dialog of the system
and copies the plugin of the chosen folder into the vault. A cancelled dialog does nothing. The core
(`plugin_add`, `src-tauri/src/plugins/add.rs`) copies `manifest.json`, `main.js` and, when present, `styles.css`
into `.nixe/plugins/<id>/`, where `<id>` is the `id` of the manifest; no other file, so no `data.json`.

The new plugin is off and is enabled like every other one. A confirmation this machine still had for the id is taken
back, so that also the same files under an id that `.nixe/local/plugins.json` still names are not enabled.

The core refuses, names the reason in the plugin list and writes nothing when

- the folder was not chosen in a dialog ([File access](backend/access.md)), or another vault is open by then,
- the folder is a link,
- `manifest.json` is missing or no valid manifest: `id` (letters, digits, `-`, `_`, at most 255), `name` and
  `version`,
- `main.js` is missing,
- one of the three files is a link, no regular file or too large (`manifest.json` over 1 MiB, the others over 32 MiB),
- `.nixe` or `.nixe/plugins` of the vault is a link,
- `.nixe/plugins/` already has an entry with the id: nothing is overwritten.

The files are written into a hidden folder of `.nixe/plugins/`, which the list skips, and that folder is renamed to
`<id>` at the end: a failure leaves no half plugin. There is no store and no update.

## Removing a plugin

**Remove** below the switch of a plugin (desktop only; #1948) is there for every listed folder, also one with an error.
It asks first; a declined question changes nothing. A plugin that runs is disabled and stopped before its folder
moves, so its commands, views and notices are gone by then. The core (`plugin_remove`,
`src-tauri/src/plugins/remove.rs`) then, under the lock of the state files and in this order,

1. takes the id out of `.nixe/local/plugins.json`,
2. takes it out of the confirmations of this vault in `plugins-confirmed.json`,
3. moves `.nixe/plugins/<id>/` with everything in it, also `data.json`, to `.trash/` of the vault; a taken name gets a
   number, as for a deleted note. An entry that is a link is moved itself, its target stays.

The entries of other plugins and other vaults stay. A failure in between leaves the plugin off and listed, and the
list shows the error. A plugin that is added again is off and asks before it runs. The move makes no commit and no
undo entry of its own. Data a plugin wrote into notes stays.

The core refuses, and changes nothing, when another vault is open by then, the name is no entry of the plugin list (a
path, `..`, a hidden folder) or `.nixe` or `.nixe/plugins` of the vault is a link.

## The plugin host

`PluginHost` (`src/app/core/plugins/plugin-host.ts`) loads plugins written for Obsidian, unchanged.

## When plugins run

`PluginRuntime` (`plugin-runtime.ts`, started in `app.config.ts`) keeps the host in step with the plugin list:

- Opening a vault enables its confirmed and enabled plugins; closing it or opening another one disables them all.
- Switching a plugin in the list enables or disables it at once; removing one stops it before its folder moves. A plugin whose files changed is disabled when
  the list is read again (on opening the vault or the settings), until it is confirmed again.
- A plugin that fails shows its error in the list and is not tried again until it is switched off and on, its
  files change or the vault is opened again.
- No plugin is waited for: one that hangs in `onload` or `onunload` holds up no other.
- `saveData` and `loadData` belong to the vault the plugin was enabled for: after it was closed, for example in
  `onunload` on a vault switch, nothing is written (it would land in the other vault) and `loadData` answers
  `null`. The host also sends the vault of the list (`PluginList.vault`) with every read and write: while the core
  already has another vault open (during a switch, or after one that failed halfway) it refuses them, and both
  reject.
- The host is loaded with the first enabled plugin. The phones and the capture window run none.

## Loading

`PluginHost.enable(manifest)` takes the parsed `manifest.json`; the code of `main.js` comes from the loader of
`PLUGIN_CODE_LOADER` (see [The CSP](#the-csp)):

1. The manifest needs `id` (letters, digits, `-`, `_`), `name` and `version`.
2. The loader loads the code; a `main.js` that cannot be loaded or does not parse (a syntax error) fails the
   plugin with its error.
3. `main.js` runs as a CommonJS module. `require("obsidian")` returns the module of `obsidian-api.ts`; any
   other module is an error.
4. The main export (`module.exports` or its `default`) must extend `Plugin`. The host creates it and awaits
   `onload`.

The plugin runs in the WebView with the full access of the app; there is no sandbox.

## Lifecycle

`PluginRegistrations` (`plugin-registrations.ts`) holds one undo function for everything a run of a plugin
registered. A new registry hooks in by handing its undo function to it (`onDisable` of the `ObsidianBridge`, which
returns the function that drops it again: what is finished earlier, such as a closed `Modal` or a detached event,
leaves the list). What an `ItemView` registers is kept in a `ViewRegistrations` of the view and released when the view
closes, at the latest on disable. All `Notice`s of a run share one undo function.

- `enable` rejects when a step of [Loading](#loading) fails: everything registered so far is undone, and the
  plugin is marked failed. `onunload` does not run then.
- `disable(id)` undoes every registration, the last one first, then runs `onunload`. It never rejects: a plugin
  whose `onunload` or undo function fails is disabled too and marked failed. Disabling a plugin whose `onload` is
  still pending works the same; what it registers later is undone at once, and its `enable` rejects.
- `reload(manifest)` is `disable`, then `enable` with a new instance and the current code.

`PluginFailures` (`plugin-failures.ts`) keeps the error of a failed plugin until it is enabled or disabled again.
The plugin list shows it; the plugin can still be switched.

## Supported API

| Obsidian | In Nixe |
|---|---|
| `Plugin` with `app`, `manifest`, `onload`, `onunload` | as in Obsidian |
| `Plugin.register`, `registerEvent`, `registerDomEvent`, `registerInterval` | undone when the plugin is disabled. `registerEvent` takes what `on` of `app.vault` and `app.metadataCache` returns; the stub's answer of any other event source does nothing |
| `Plugin.addCommand` with `callback` or `checkCallback` | a command `<plugin id>:<id>` in the `CommandRegistry`, titled `<plugin name>: <name>`, group Other. `checkCallback(true)` decides whether the palette shows it; a check that throws hides it |
| `Plugin.addCommand` with `editorCallback` or `editorCheckCallback` | the same command, but only available while an editor holds the open note; the palette hides it otherwise. The callbacks get the `Editor` and the `MarkdownView` |
| `Editor`: `getValue`, `setValue`, `getLine`, `lineCount`, `getCursor`, `setCursor`, `getSelection`, `replaceSelection`, `replaceRange`, `getRange`, `lastLine`, `transaction` | `EditorFacade` (`editor-facade.ts`) over the CodeMirror view; positions are 0-based `{ line, ch }` and moved into the note; the changes of one `transaction` all refer to the text before it. Everything one command changes (of any of the four callbacks, also through `MarkdownView.editor`) is applied as one transaction: one undo step. A call outside a command (a timer, or after an `await` of an async callback) is a step of its own. With several cursors `getCursor`, `getSelection` and `replaceSelection` mean the main selection |
| `Plugin.registerMarkdownCodeBlockProcessor(language, handler, sortOrder)` | `PluginMarkdown` (`plugin-markdown.ts`): the preview replaces each ```` ```language ```` block by an element `el` that `handler(source, el, ctx)` fills. A handler of another plugin for the same language is not asked; the first by `sortOrder` wins |
| `Plugin.registerMarkdownPostProcessor(processor, sortOrder)` | runs once for each rendered note in the preview, after embeds and diagrams, with an element of the whole note (not one section as in Obsidian) |
| `MarkdownPostProcessorContext` | `sourcePath`, relative to the vault, absolute only for a note outside it (for a code block of an embedded note the path of that note); `addChild(child)` loads a `MarkdownRenderChild` (or any object with `load` and `unload`) that unloads when the note renders again or the plugin is disabled; `getSectionInfo(el)` gives `{ text, lineStart, lineEnd }` of the top-level block that holds `el`, or `null` (also for an element inside an embedded note) |
| `parseFrontMatterEntry(frontmatter, key)` | the value of `key` (a `RegExp` takes the first matching key), `null` when the front matter or the key is missing (Number Headings reads its settings with it) |
| `String.prototype.contains(s)` | added while the plugin system is active, the same as `includes`; never over an existing member (Number Headings calls it) |
| `parseYaml(text)`, element helpers (`createEl`, `createDiv`, `createSpan`, `empty`, `setText`, `addClass`, `removeClass`, `toggleClass`, `hasClass`, `setAttr`, `onClickEvent`) | `parseYaml` is the `yaml` parser; the helpers are added once to `HTMLElement.prototype`, never over an existing member (Obsidian Charts needs both) |
| `Modal` with `app`, `containerEl`, `titleEl`, `contentEl`, `open`, `close`, `onOpen`, `onClose` | `containerEl` shows in a dialog over the app (`plugin-modals.ts`, `app-plugin-modal`), named by the text of `titleEl`. Escape, the close button, `close` and disabling the plugin close it. The plugin's elements stay as it makes them, without Obsidian's styles |
| `app.fileManager.processFrontMatter(file, fn)` | see [Vault and metadata](#vault-and-metadata) |
| `app.workspace.activeLeaf` | the leaf of the note of the active tab, `null` when the tab shows no note |
| `MarkdownView`, `app.workspace.getActiveViewOfType(MarkdownView)` | a view while a Markdown note is open, else `null`. Its `file` is the `TFile` of the note; of a note outside the vault it has only the absolute `path` |
| `Plugin.loadData`, `saveData` | `.nixe/plugins/<id>/data.json` of the vault. `loadData` answers `null` without the file (and rejects when it is no JSON); `saveData` writes the JSON text, the saves of one plugin in order. The core refuses ids with a path, a link on the way and a file over 1 MiB (`plugins.rs`) |
| `Plugin.addSettingTab` with a `PluginSettingTab`, `Setting` | a page with the name of the plugin in the settings group **Plugins**, until the plugin is disabled; every tab is a section of it |
| `Setting.setName`, `setDesc`, `addText`, `addToggle`, `addDropdown`, `addSlider`, `addButton` | a row of the page: a text field, a switch, a select, a number field (`setLimits`) and a button (`setCta`, `setWarning`); `onChange` and `onClick` run as in Obsidian. `setTooltip` of a `Setting` or one of its controls is the tooltip of the name of the row. The tab builds no DOM: `containerEl` only collects the settings, and its other members are stubs |
| `Plugin.registerView` with an `ItemView` (`app`, `leaf`, `containerEl`, `contentEl`, `getViewType`, `getDisplayText`, `onOpen`, `onClose`) | a view of the sidebar, see [Views](#views). A type that is already registered is an error |
| `app.workspace.getRightLeaf`, `getLeftLeaf`, `getLeavesOfType`, `detachLeavesOfType`, `revealLeaf`; `WorkspaceLeaf.view`, `setViewState`, `detach` | a leaf holds one view of the sidebar, whichever side the plugin asks for |
| `app.workspace.getActiveFile`, `openLinkText(linktext, sourcePath, newLeaf?)`, `getLeaf(newLeaf?)` with `openFile`, `getLeavesOfType("markdown")`, `on`, `offref` | the notes of the tabs (`plugin-workspace.ts`). `getActiveFile` is the `TFile` of the note of the active tab; null for a view, a note outside the vault or no note. `openLinkText` resolves the link as the editor does: `[[Root name:Note]]` and links of a further root through the workspace, else the unique name of the vault (an ambiguous name opens nothing); a note opens in a tab and scrolls to a `#heading`, a PDF or an EPUB book in the reader (a `#highlight=<id>` passes on), a `[[#Heading]]` link scrolls the note `sourcePath` names, any other file and a link that leads nowhere open nothing. `getLeaf()` and `getUnpinnedLeaf()` are the active tab, `getLeaf(true)` and `splitActiveLeaf()` (or `"tab"`, `"split"`, `"window"`) a new tab; `leaf.view.file` is the note it shows. The events `file-open` (the `TFile`, or null) and `active-leaf-change` (the leaf) fire when the active note or tab changes, not at start (`file-open` waits for a note that was just created to reach the vault); the tabs are watched only while a plugin listens. Not mapped: splits, pinned leaves, layout persistence. `ItemView` has `registerEvent`, `registerDomEvent`, `registerInterval` and `register`; they are undone when the view closes. |
| `window.app`, `window.moment` | while at least one plugin is enabled: the `app` of the plugin enabled last that still is, and Moment.js (only its English locale) |
| `app.internalPlugins.getPluginById("daily-notes")`, `.plugins["daily-notes"]` with `instance.options` | the folder, format and template of the daily notes of Nixe, read when the plugin is enabled |
| `Vault.recurseChildren`, `normalizePath`, `app.isMobile` | as in Obsidian; `isMobile` is always `false` |
| `Notice(text, duration?)` with `setMessage`, `hide` | a toast of 5 s, `duration` ms, or until the user closes it with `0`; closed when the plugin is disabled |
| `app.vault`: `getMarkdownFiles`, `getAbstractFileByPath`, `read`, `cachedRead`, `modify`, `create`, `delete`, `rename`, `on`, `offref`; `TAbstractFile`, `TFile`, `TFolder` | see [Vault and metadata](#vault-and-metadata) |
| `app.metadataCache`: `getFileCache`, `getFirstLinkpathDest`, `on`, `offref` | see [Vault and metadata](#vault-and-metadata) |

A processor that throws or rejects shows an error in the place of its block (a post-processor: at the end of
the note): the name of the plugin, what to do, and the text of the exception under "Details"; the note and the other processors are not affected. Disabling a plugin removes its processors and
unloads its children; the preview renders the note again, so a block it replaced shows as a code block. Only the
reading view runs processors: not the export, the link preview or the live-preview editor. A render that comes
while an earlier one still waits for a processor replaces it (the earlier chain stops at its next step); a processor
disabled meanwhile is skipped, and a child it adds afterwards unloads at once. The preview clears the output of
a note before it renders it again and when it closes. While a processor is registered, each render has its own element
(`div.note-render` below the article): what a post-processor does to it (classes, styles, listeners, output after an
`await`) goes with that render.

Any other member of the module or of `app` is a stub: it can be extended, called and read further, and it is
added to `PluginHost.unmapped(id)` ([what the list shows](#what-a-plugin-misses)). `MarkdownView.editor` is the
`Editor` while an editor shows the note, else `undefined`.

The settings tab is built by `plugin-settings.ts`: the tab runs `display()` once, when its page is first shown, and
the items live on until the plugin is disabled. Helix has no tooltip for the name of a row: the settings tab puts it
on the label of the page of the plugin (`plugin-tooltips.ts`), not in search results. `Setting` controls beyond the
list above, `SuggestModal` and `FuzzySuggestModal` are not mapped.

## What a plugin misses

Below the switch of an enabled plugin that used an unmapped member, the plugin list says how many it used and names
them (#1985), for example `app.workspace.trigger` or `obsidian.setIcon`; more than five names are folded away.
**Copy names** puts them on the clipboard, one per line, for a bug report. A plugin that used none, and a disabled
one, has no note. A plugin whose `onload` failed keeps it: it is still enabled.

`PluginUnmapped` (`plugin-unmapped.ts`) keeps the names of the current run as a signal, apart from the host like
`PluginFailures`, so the list follows the plugin: a name it touches later, for example in a command, appears without
a restart. The readers learn of it in a microtask, because a plugin can touch the API while Angular computes or
renders. Disabling the plugin or reloading it forgets the names. They are not stored.

The names are what the plugin *read*, not what broke: a plugin that only checks whether a member exists lists it too.

## Views

`PluginViewRegistry` (`plugin-views.ts`) holds the registered types and the open views, at most one for each type.

- `leaf.setViewState({ type })` creates the view and runs `onOpen`; its entry, titled `getDisplayText()`, joins the
  activity bar. A second leaf of the same type joins the open view. `revealLeaf` shows the view in the sidebar
  (`app-plugin-view` in `src/app/features/sidebar/`).
- The view closes with its **Close view** button, `detach`, `detachLeavesOfType`, or when the plugin is disabled:
  `onClose` runs once, what the view registered is released, the entry and the `containerEl` go, and the sidebar
  falls back to the files. Nothing waits for a pending `onOpen` or `onClose`; what they register after the close is
  undone at once.
- Choosing another view or collapsing the sidebar only hides the view; it stays open, as in Obsidian.
- A view whose `onOpen` fails is closed and `setViewState` rejects. The plugin is marked failed, also after an
  `onClose` that fails.

The views use the sidebar, not the right panel, which belongs to the open note. The phone layout shows none. Not
mapped: tabs and splits, and Obsidian's DOM helpers (`empty`, `createEl`, …) on
its elements.

## Vault and metadata

`PluginVault` (`plugin-vault.ts`) keeps the files of the open vault as `TFile` and `TFolder` (`vault-files.ts`) and
the metadata of every note (`plugin-metadata.ts`) while at least one plugin is enabled. It follows the changes the
index reports (`IndexService.onChanges`) and starts over when another vault opens.

- **Paths** are relative to the vault. An absolute path, `..` and anything hidden (a part that starts with `.`, so
  also `.git/`, `.nixe/` and `.trash/`) is refused before the core is called. The core resolves links and refuses what leads out of
  the vault (`read_vault_file`, `fileops.rs`, `write.rs`). This confines the API, not the plugin: it still runs
  with the full access of the app.
- `read` and `cachedRead` both read the disk.
- `modify` of a note with an open editor changes the editor and saves it; any other note is written only while it
  holds what was read just before. `modify` and `create` take notes (`.md`, `.markdown`, `.mdown`, `.mkd`, `.txt`)
  and `.base` files.
- `processFrontMatter(file, fn)` hands `fn` the front matter of the note as an object and writes back the keys it
  added, changed or removed, one by one: the other keys, their order, comments and the body stay. A note without
  front matter gets one. It works on the text of an open editor, with its unsaved changes. When `fn` throws, the
  front matter is no valid mapping or a key cannot be changed safely, nothing is written and the promise rejects.
- `delete` moves to `.trash/`. `rename` also rewrites the links to the file, unlike in Obsidian; when notes change
  by that, the user is asked, and `rename` rejects when they decline.
- **Vault events** `create`, `modify`, `delete` and `rename` (with the old path) also come for changes made elsewhere.
  `modify` comes when the watcher of the core reports the write, after about 300 ms.
- `getFileCache` has `headings`, `links`, `embeds`, `tags` (of the text) with their positions and `frontmatter`. The
  notes are read in the background when the first plugin is enabled: until then the answer is `null`, and
  `changed` follows. `changed` (file, text, metadata) also follows every change of a note.
- `getFirstLinkpathDest` takes the path from the vault root, then from the folder of the note, then the name
  anywhere; of several files the one with the shortest path.

`TFile.stat` and `TAbstractFile.vault` are not mapped.

## Number Headings

1.16.0 loads unchanged and works: its four commands show in the palette while a note is open. The two numbering
commands change the headings of the open note, with the settings of its front matter (`number headings: …` and
the older `number-headings-*` keys); **(and show options)** then shows its dialog, whose **Yes** buttons write the
setting into the front matter, as **Save settings to front matter** does. Its settings tab shows its controls and
tooltips; the explanatory text it builds above them is dropped, like all DOM of a settings tab.

`e2e/plugins.e2e.ts` enables it in the demo build, runs its numbering command and disables it. The demo has no
`nixe-plugin` protocol: the test answers its URL with the wrapped `main.js`, so without the test a plugin enabled in
the demo fails to load.

## Calendar

1.5.10 loads unchanged (`fixtures/plugins/calendar/`, `plugin-workspace.spec.ts`). Its view opens in the sidebar and a
click on a day opens the daily note of that day, with Ctrl in a new tab. Its confirm dialog before it creates a
missing note works (`Modal`). Not mapped:

- `app.vault.createFolder`: a missing note is only created in a folder that exists
- `FileView`: the day of the open note is not highlighted; `Menu`: no context menu

## Compatibility matrix

Four plugins are the targets. `src/app/core/plugins/compat.spec.ts` loads a fixture of each with `PluginHost` and
checks its main function. Obsidian Charts (AGPL-3.0) and Highlightr (MPL-2.0) are not vendored: their licenses rule
out copying the released `main.js`. `fixtures/plugins/obsidian-charts/` and `fixtures/plugins/highlightr/` are
hand-written stand-ins (a `manifest.json` and a `main.js` that make the same API calls as the real plugin); they
test the API, not the plugin.

| Plugin | Version | Fixture | Status | What works today (spec) |
|---|---|---|---|---|
| Number Headings | 1.16.0 | `fixtures/plugins/number-headings-obsidian/` (released build) | works | loads and registers its four commands; numbers and unnumbers the headings of the open note, shows its dialog and saves its settings to the front matter (`plugin-host.spec.ts`, `plugin-markdown.spec.ts`). See [Number Headings](#number-headings) |
| Calendar | 1.5.10 | `fixtures/plugins/calendar/` (released build) | works | loads and registers its commands (`compat.spec.ts`); the view and the daily notes (`plugin-workspace.spec.ts`). Not mapped: see [Calendar](#calendar) |
| Obsidian Charts | stand-in | `fixtures/plugins/obsidian-charts/` | stand-in | a `chart` code block in the preview and its insert command (`compat.spec.ts`) |
| Highlightr | stand-in | `fixtures/plugins/highlightr/` | stand-in | a preview post-processor and an editor command (`compat.spec.ts`) |

Every row of [Supported API](#supported-api) has a spec: `editor-facade.spec.ts` (`Editor`), `plugin-markdown.spec.ts`
(processors, `MarkdownPostProcessorContext`), `plugin-views.spec.ts` (views, leaves), `plugin-workspace.spec.ts`
(workspace, events), `plugin-vault.spec.ts` (vault, metadata), `plugin-settings.spec.ts` (settings, `Setting`,
`Notice`, `loadData`/`saveData`), `plugin-host.spec.ts` (lifecycle, commands, `window.moment`) and
`compat.spec.ts` (daily notes, `isMobile`, `normalizePath`, `recurseChildren`, `toggleClass`).

**Plugin folder:** `.nixe/plugins/<id>/` of the vault holds `manifest.json` and `main.js`; see
[The plugin list](#the-plugin-list). **Trust model:** a plugin runs with the full access of the app, without a
sandbox; the user confirms enabling it, and the confirmation holds for the SHA-256 of its files: changed files ask
again (see [The plugin list](#the-plugin-list) and [Loading](#loading)).

## The CSP

Plugin code comes over the custom protocol `nixe-plugin` of the core
([ADR 0023](adr/0023-plugin-code-runs-from-a-custom-protocol-under-the-csp.md)), the one script source the CSP
admits besides the app: `script-src` in `src-tauri/tauri.conf.json` is
`'self' nixe-plugin: http://nixe-plugin.localhost` (macOS and Linux, Windows), with no `'unsafe-eval'`. The dev app
has no CSP (`devCsp` is `null`), so a plugin counts as working only when it works in the packaged app.

**The core** (`src-tauri/src/plugins/code.rs`) answers `nixe-plugin://localhost/<id>` with `main.js` of
`.nixe/plugins/<id>/` of the open vault, wrapped as a script: the code as the body of a function with the
parameters of the CommonJS shim (`module`, `exports`, `require`, `createEl`, `createDiv`, `createSpan`), handed
with the id to `globalThis.__nixePluginCode`. The code starts on the first line, so line numbers in errors are
those of `main.js`. The answer is `text/javascript`, `Cache-Control: no-store` (a reload runs the current file) and
carries `Access-Control-Allow-Origin` for the origin of the app (in a debug build also the dev server). It refuses
with a 403 a request

- from any webview but the main window,
- of any other URL form or for an invalid id, or without an open vault,
- for a plugin that is not in `.nixe/local/plugins.json` and confirmed on this machine,
- when the SHA-256 of `manifest.json`, `main.js` and `styles.css` is not the one the user confirmed; the hash is
  computed from the very bytes it answers with,
- when a part of the path is a link, a file is no regular file or larger than 32 MiB, or `main.js` is no UTF-8.

iOS and Android register no protocol (the module is built for the desktop only), and `tauri.ios.conf.json` and
`tauri.android.conf.json` set `script-src` back to `'self'`. `src-tauri/tests/it/csp.rs` asserts the CSP of all three.

**The host** takes the code from `PLUGIN_CODE_LOADER`. In the app that is `PluginScriptService`
(`plugin-script.service.ts`): it adds a `<script crossorigin="anonymous">` for the protocol URL, takes the function
the script hands over and removes the element. A syntax error throws nowhere: the script hands nothing over, and
the service rejects with the error of the window's `error` event, so the plugin is marked failed. The parameters and
the name of the handover function are in `plugin-code.ts` and in `code.rs`; `plugin-code.spec.ts` checks that they
agree. The specs have no protocol: `PluginCodeStand` (`src/testing/plugin-code-stand.ts`) makes the code from the
text of a `main.js`.
