# Plugins

`PluginHost` (`src/app/core/plugins/plugin-host.ts`) loads plugins written for Obsidian, unchanged. It is a
spike (#909): only its tests call it, with the fixture in `fixtures/plugins/`. No part of the app loads a
plugin yet.

## Loading

`PluginHost.load(manifest, mainJs)` takes the parsed `manifest.json` and the text of `main.js`:

1. The manifest needs `id` (letters, digits, `-`, `_`), `name` and `version`.
2. `main.js` runs as a CommonJS module. `require("obsidian")` returns the module of `obsidian-api.ts`; any
   other module is an error.
3. The main export (`module.exports` or its `default`) must extend `Plugin`. The host creates it and awaits
   `onload`.

When a step fails, `load` rejects and the commands registered so far are removed. The plugin runs in the
WebView with the full access of the app; there is no sandbox.

## Supported API

| Obsidian | In Nixe |
|---|---|
| `Plugin` with `app`, `manifest`, `onload` | as in Obsidian |
| `Plugin.addCommand` with `callback` or `checkCallback` | a command `<plugin id>:<id>` in the `CommandRegistry`, titled `<plugin name>: <name>`, group Other. `checkCallback(true)` decides whether the palette shows it; a check that throws hides it |
| `MarkdownView`, `app.workspace.getActiveViewOfType(MarkdownView)` | a view with `file.path` while a Markdown note is open, else `null` |

Any other member of the module or of `app` is a stub: it can be extended, called and read further, and it is
added to `PluginHost.unmapped(id)`. `loadData` answers `null`; `saveData`, `addSettingTab` and
`registerInterval` do nothing; `MarkdownView.editor` is `undefined`. These are on the list too.

## Number Headings

1.16.0 loads unchanged and its four commands show in the palette while a note is open. They change nothing
yet, because a view has no editor. Not mapped (the first group found at run time, all of it checked by
reading `main.js`):

- To load and show the commands: `Plugin.loadData`, `Plugin.addSettingTab`, `Plugin.registerInterval`,
  `PluginSettingTab`, `Modal`, `app.metadataCache.getFileCache`, `app.workspace.getActiveFile`,
  `MarkdownView.editor`
- To number headings: `Editor.getLine`, `getRange`, `lastLine`, `transaction`; `CachedMetadata.headings`
  (`heading`, `level`, `position.start.line`) and `frontmatter`; `parseFrontMatterEntry`;
  `String.prototype.contains`, which Obsidian adds
- To save its settings in a note: `app.fileManager.processFrontMatter`
- For its settings and dialog: `Plugin.saveData`; `Setting` (`setName`, `setDesc`, `addToggle`, `addSlider`,
  `addText`, and on their controls `setValue`, `onChange`, `setTooltip`, `setLimits`, `setDynamicTooltip`);
  `PluginSettingTab.containerEl`; `app.workspace.activeLeaf`; `Modal` (`open`, `close`, `contentEl`,
  `titleEl`); the DOM helpers
  `createEl`, `empty`, `setText`, `onClickEvent`

## Open: the CSP

The host runs `main.js` with `new Function`. The CSP of the packaged app (`script-src 'self'` in
`src-tauri/tauri.conf.json`) refuses that; the dev app has no CSP. Before a plugin can run for users, a
decision is needed on how its code gets past the CSP, for example `'unsafe-eval'` for the whole app or
scripts served by a custom protocol.
