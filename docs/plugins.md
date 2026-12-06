# Plugins

The settings list the plugins of the vault and enable them ([The plugin list](#the-plugin-list)). Enabling
does not run a plugin yet: nothing calls the host below.

## The plugin list

**Settings → Vault → Plugins** (#910) lists the folders of `.nixe/plugins/<id>/`. Every plugin is disabled.
Enabling asks first, with the warning that a plugin runs with the full access of the app; disabling does not ask.

A folder is listed with its error and cannot be enabled when it is a link, when its `manifest.json` is missing,
unreadable or no valid manifest (see [Loading](#loading)), or when the `id` in it is not the name of the folder.
Hidden folders are not listed.

The enabled ids are in `.nixe/local/plugins.json` (`{ "enabled": ["<id>"] }`). In a Git repository, enabling adds
`.nixe/local/` to `.gitignore` when Git does not ignore it yet. A vault can still bring the file along (committed,
or copied by another sync), so it alone enables nothing: an id counts only when `plugins-confirmed.json` in the app
data directory of this machine lists it for the path of the vault too. On a second machine, in another clone and
after `.nixe/local/` was deleted, a plugin is disabled.

The confirmation is for the id, not for the code: a changed `main.js`, for example after a Git pull, stays enabled.

The core reads and writes the state (`src-tauri/src/plugins.rs`); `plugin-discovery.ts` validates the manifest and
`PluginState` (`plugin-state.ts`) asks and keeps the list, both in `src/app/core/plugins/`.

## The plugin host

`PluginHost` (`src/app/core/plugins/plugin-host.ts`) loads plugins written for Obsidian, unchanged. Only
its tests call it, with the fixture in `fixtures/plugins/`. No part of the app loads a plugin yet.

## Loading

`PluginHost.enable(manifest, mainJs)` takes the parsed `manifest.json` and the text of `main.js`:

1. The manifest needs `id` (letters, digits, `-`, `_`), `name` and `version`.
2. `main.js` runs as a CommonJS module. `require("obsidian")` returns the module of `obsidian-api.ts`; any
   other module is an error.
3. The main export (`module.exports` or its `default`) must extend `Plugin`. The host creates it and awaits
   `onload`.

The plugin runs in the WebView with the full access of the app; there is no sandbox.

## Lifecycle

`PluginRegistrations` (`plugin-registrations.ts`) holds one undo function for everything a run of a plugin
registered. A new registry hooks in by handing its undo function to it (`onDisable` of the `ObsidianBridge`).

- `enable` rejects when a step of [Loading](#loading) fails: everything registered so far is undone, and the
  plugin is marked failed. `onunload` does not run then.
- `disable(id)` undoes every registration, the last one first, then runs `onunload`. It never rejects: a plugin
  whose `onunload` or undo function fails is disabled too and marked failed. Disabling a plugin whose `onload` is
  still pending works the same; what it registers later is undone at once, and its `enable` rejects.
- `reload(manifest, mainJs)` is `disable`, then `enable` with a new instance.

`PluginFailures` (`plugin-failures.ts`) keeps the error of a failed plugin until it is enabled or disabled again.
The plugin list shows it; the plugin can still be switched.

## Supported API

| Obsidian | In Nixe |
|---|---|
| `Plugin` with `app`, `manifest`, `onload`, `onunload` | as in Obsidian |
| `Plugin.register`, `registerEvent`, `registerDomEvent`, `registerInterval` | undone when the plugin is disabled. No event source of Nixe is mapped yet: `registerEvent` takes the stub's answer and does nothing |
| `Plugin.addCommand` with `callback` or `checkCallback` | a command `<plugin id>:<id>` in the `CommandRegistry`, titled `<plugin name>: <name>`, group Other. `checkCallback(true)` decides whether the palette shows it; a check that throws hides it |
| `Plugin.addCommand` with `editorCallback` or `editorCheckCallback` | the same command, but only available while an editor holds the open note; the palette hides it otherwise. The callbacks get the `Editor` and the `MarkdownView` |
| `Editor`: `getValue`, `setValue`, `getLine`, `lineCount`, `getCursor`, `setCursor`, `getSelection`, `replaceSelection`, `replaceRange`, `getRange`, `lastLine`, `transaction` | `EditorFacade` (`editor-facade.ts`) over the CodeMirror view; positions are 0-based `{ line, ch }` and moved into the note; the changes of one `transaction` all refer to the text before it. Everything one command changes (of any of the four callbacks, also through `MarkdownView.editor`) is applied as one transaction: one undo step. A call outside a command (a timer, or after an `await` of an async callback) is a step of its own |
| `Plugin.registerMarkdownCodeBlockProcessor(language, handler, sortOrder)` | `PluginMarkdown` (`plugin-markdown.ts`): the preview replaces each ```` ```language ```` block by an element `el` that `handler(source, el, ctx)` fills. A handler of another plugin for the same language is not asked; the first by `sortOrder` wins |
| `Plugin.registerMarkdownPostProcessor(processor, sortOrder)` | runs once for each rendered note in the preview, after embeds and diagrams, with the element of the whole note (not one section as in Obsidian) |
| `MarkdownPostProcessorContext` | `sourcePath` (for a code block of an embedded note the path of that note); `addChild(child)` loads a `MarkdownRenderChild` (or any object with `load` and `unload`) that unloads when the note renders again or the plugin is disabled; `getSectionInfo(el)` gives `{ text, lineStart, lineEnd }` of the top-level block that holds `el`, or `null` (also for an element inside an embedded note) |
| `parseYaml(text)`, element helpers (`createEl`, `createDiv`, `createSpan`, `empty`, `setText`, `addClass`, `removeClass`, `toggleClass`, `hasClass`, `setAttr`) | `parseYaml` is the `yaml` parser; the helpers are added once to `HTMLElement.prototype`, never over an existing member (Obsidian Charts needs both) |
| `MarkdownView`, `app.workspace.getActiveViewOfType(MarkdownView)` | a view with `file.path` while a Markdown note is open, else `null` |
| `Plugin.loadData`, `saveData` | `.nixe/plugins/<id>/data.json` of the vault. `loadData` answers `null` without the file (and rejects when it is no JSON); `saveData` writes the JSON text, the saves of one plugin in order. The core refuses ids with a path, a link on the way and a file over 1 MiB (`plugins.rs`) |
| `Plugin.addSettingTab` with a `PluginSettingTab`, `Setting` | a page with the name of the plugin in the settings group **Plugins**, until the plugin is disabled; every tab is a section of it |
| `Setting.setName`, `setDesc`, `addText`, `addToggle`, `addDropdown`, `addSlider`, `addButton` | a row of the page: a text field, a switch, a select, a number field (`setLimits`) and a button (`setCta`, `setWarning`); `onChange` and `onClick` run as in Obsidian. The tab builds no DOM: `containerEl` only collects the settings, and its other members are stubs |
| `Notice(text, duration?)` with `setMessage`, `hide` | a toast of 5 s, `duration` ms, or until the user closes it with `0`; closed when the plugin is disabled |

A processor that throws or rejects shows `Plugin <id>: <message>` in the place of its block (a post-processor: at the end of
the note); the note and the other processors are not affected. Disabling a plugin removes its processors and
unloads its children; the preview renders the note again, so a block it replaced shows as a code block. Only the
reading view runs processors: not the export, the link preview or the live-preview editor. A render that comes
while an earlier one still waits for a processor replaces it (the earlier chain stops at its next step); a processor
disabled meanwhile is skipped, and a child it adds afterwards unloads at once. The preview clears the output of
a note before it renders it again and when it closes.

Any other member of the module or of `app` is a stub: it can be extended, called and read further, and it is
added to `PluginHost.unmapped(id)`. `MarkdownView.editor` is the `Editor` while an editor shows the note, else `undefined`.

The settings tab is built by `plugin-settings.ts`: the tab runs `display()` once, when its page is first shown, and
the items live on until the plugin is disabled. `Setting` controls beyond the list above, `Modal` and
`FuzzySuggestModal` are not mapped.

## Number Headings

1.16.0 loads unchanged and its four commands show in the palette while a note is open. They still change
nothing: its numbering also needs the metadata cache (#915). `MarkdownView.editor` is mapped now. Not mapped (the first group found at run time, all of it checked by
reading `main.js`):

- To load and show the commands: `Modal`, `app.metadataCache.getFileCache`, `app.workspace.getActiveFile`
- To number headings: `CachedMetadata.headings`
  (`heading`, `level`, `position.start.line`) and `frontmatter`; `parseFrontMatterEntry`;
  `String.prototype.contains`, which Obsidian adds
- To save its settings in a note: `app.fileManager.processFrontMatter`
- For its settings and dialog: `Setting.setTooltip` (reported, ignored); the DOM helpers `createEl`,
  `setText`, `onClickEvent` on `containerEl`; `app.workspace.activeLeaf`; `Modal` (`open`, `close`, `contentEl`,
  `titleEl`)

## Open: the CSP

The host runs `main.js` with `new Function`. The CSP of the packaged app (`script-src 'self'` in
`src-tauri/tauri.conf.json`) refuses that; the dev app has no CSP. Before a plugin can run for users, a
decision is needed on how its code gets past the CSP, for example `'unsafe-eval'` for the whole app or
scripts served by a custom protocol.
