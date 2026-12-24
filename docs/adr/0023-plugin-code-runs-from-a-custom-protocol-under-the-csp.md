# ADR 0023: Plugin code runs from a custom protocol under the CSP

- Status: Accepted (#1618, 2026-12-20)
- Date: 2026-12-20
- Issues: #1616 (PBI of Feature #1582); the implementation is #1618

## Context

The plugin host ([`plugin-host.ts`](../../src/app/core/plugins/plugin-host.ts)) loads plugins
written for Obsidian, unchanged, and runs their `main.js` with `new Function` (a CommonJS shim).
The CSP of the packaged app in [`tauri.conf.json`](../../src-tauri/tauri.conf.json) has
`script-src 'self'`, which refuses that. `devCsp` is `null`, so plugins work in the dev app only.

A plugin runs with the full access of the app, and its code comes from the vault, which Git or
another sync can change. The plugins use the DOM of the app (`containerEl` of `ItemView` and
`Modal`, the elements of the Markdown processors) and synchronous parts of the Obsidian API
([plugins.md](../plugins.md#supported-api)). The CSP also protects the rest of the app: it renders
Markdown, web archives, books and PDFs that others wrote, and markup that gets through there must
not become a script.

## Decision

1. **The core serves the plugin code as a script over a custom protocol, `nixe-plugin`.**
   `script-src` gets the source of that protocol and nothing else: no `'unsafe-eval'`, no
   `'unsafe-inline'`, no `blob:`, no `asset:`. The host loads a plugin with a `<script>` element
   instead of `new Function`. The script runs in the app's own window, so the DOM and the
   synchronous API stay as they are.
2. **The core wraps `main.js`.** The response is `main.js` as the body of a function with the
   parameters of the CommonJS shim (`module`, `exports`, `require`, `createEl`, `createDiv`,
   `createSpan`), handed with the plugin id to a function of the host. The host calls it as it
   calls the result of `new Function` today. The wrapper adds no line before the code, so line
   numbers in errors are those of `main.js`.
3. **The protocol serves one kind of file, and only for a confirmed plugin.** The one URL form
   names a plugin id; the answer is `.nixe/plugins/<id>/main.js` of the open vault. The handler
   refuses a request
   - from any webview but the main window (the hidden windows that render web pages for links
     must not read plugin code),
   - for an id that is not valid, or not enabled and confirmed on this machine (the rule of
     [`plugins.rs`](../../src-tauri/src/plugins.rs)),
   - when the code is not the one the user confirmed (decision 4),
   - when a part of the path is a link, the file is no regular file or it exceeds a size limit of
     its own (released plugins are larger than the limit of `data.json` allows for data).
4. **The trust confirmation stays the gate, and the core now enforces it.** Enabling still asks,
   with the warning that a plugin has the full access of the app. The confirmation is per machine
   and holds only for the code it was given for, as for agent scripts
   ([ADR 0011](0011-agent-scripts-in-nixe.md)): #1617 stores a hash of `manifest.json`, `main.js`
   and `styles.css`, and a plugin whose files changed asks again. The handler checks that hash on
   the very text it answers with, so no change between the check and the load gets through.
5. **Plugins run on the desktop only, at first.** iOS and Android do not register the protocol, the
   app loads no plugin there and `script-src` stays `'self'`. Phones are a later decision of their
   own.

## Consequences

For the CSP in `tauri.conf.json`:

- `script-src` becomes `'self' nixe-plugin: http://nixe-plugin.localhost`. Tauri serves a custom
  protocol as `nixe-plugin://localhost/` on macOS and Linux and as `http://nixe-plugin.localhost/`
  on Windows, so both forms are listed. A window with `useHttpsScheme` would get
  `https://nixe-plugin.localhost` there; the app sets none. Tauri still adds its hashes and nonces
  to the directive.
- No other directive changes. New files `tauri.ios.conf.json` and `tauri.android.conf.json` set
  `script-src` back to `'self'`.
- [`src-tauri/tests/it/csp.rs`](../../src-tauri/tests/it/csp.rs) asserts the whole CSP and changes with
  it. The EPUB frames inherit the policy; they still run no script, because their `sandbox` has
  no `allow-scripts` ([ADR 0009](0009-epub-reader-foliate-js-sandbox-and-storage.md)).

For the rest of the app:

- Injected markup still cannot run inline code or evaluate a string. What it gains is a `<script>`
  that loads the code of a plugin, in the version the user already confirmed.
- The new source is only as narrow as the handler. A handler that served other paths would let
  any file of the vault run as script, so its refusals are tested as security code.

For plugins:

- A plugin that calls `eval` or `new Function` itself, injects inline scripts or loads scripts
  from elsewhere fails in the packaged app. The dev app has no CSP and does not show this, so a
  plugin counts as working only when it works under the CSP.
- `connect-src` stays, so `fetch` to other hosts stays refused. This is no confinement of a
  plugin: it can use the commands of the core, and `img-src` allows `https:`.

For the implementation (#1618):

- The CommonJS shim is in the core and in the host, and both must agree.
- The request is cross-origin for the app. The script element needs `crossorigin` and the
  response an `Access-Control-Allow-Origin` for the app's origin, else errors of a plugin show only
  as "Script error.". The response forbids caching, so a reload runs the current file.
- A syntax error in `main.js` throws no exception in the host: the host reports a load after
  which nothing was handed over as a failed plugin, with the error of the window's `error` event.
- Tests and the demo build have no protocol: the host takes the loading of the code from a
  replaceable service.

## Alternatives

- **`'unsafe-eval'` for the whole app.** The smallest change: `new Function` keeps working, also
  inside plugins. Not chosen: it lifts the protection for every view, permanently and also for
  users without a plugin, so that any injection that reaches `eval` or `Function` runs with the
  Tauri commands. The core could not enforce the confirmation either.
- **A sandboxed iframe with a message bridge.** The only option that would confine a plugin. Not
  chosen, because little of the Obsidian API survives it. Asynchronous calls (vault read and
  write, `loadData`, commands with `callback`) can cross a bridge. The synchronous ones cannot:
  `Editor`, `metadataCache.getFileCache`, `getAbstractFileByPath`, `checkCallback`. Neither can
  anything that shares DOM with the app: `ItemView.containerEl`, `Modal`, the Markdown
  post-processors and code block processors, `window.app`. Of the four target plugins, none would
  load unchanged. The iframe also needs a document with a CSP of its own to run the code, since
  `blob:` and `srcdoc` frames inherit the app's.
- **`blob:` in `script-src`.** The host could make the script from the text it has. Not chosen:
  any script in the app could then run any string as code, which is `'unsafe-eval'` by another
  name.
- **The `asset:` protocol in `script-src`.** Not chosen: its scope is every file of the machine.
