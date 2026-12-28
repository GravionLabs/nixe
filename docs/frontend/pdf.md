# PDF.js

The PDF tab (Feature #752) renders with PDF.js (`pdfjs-dist`, legacy build) under the rules of ADR
[0013](../adr/0013-pdf-tab-pdfjs-sandbox-and-storage.md). This page describes the tab (#833), its
page navigation and links (#836), its reading position (#838), find (#839), its outline (#840), its zoom (#837) and how the library gets into the app. Highlights in a PDF (#829) are in [highlights.md](../highlights.md#in-the-pdf-tab).

## The tab

`PdfTabsService.open(path)` opens a PDF as a tab of the main area (the ways to get there:
[Opening a PDF](#opening-a-pdf)). In `ng serve` and the demo build, `window.__nixeDev.openPdf(path)`
calls it too (`app.config.ts`), for the e2e tests and the screenshots.

```text
open(path) ── mobile? ──> PdfService.openWithSystem (system opener, no tab)
     │
     ├─ a tab shows the path already ─> focus it
     ├─ the same path is being read ──> wait for that read, focus its tab
     └─ PdfService.load(path) ── backend.readPdf ── openPdfDocument ──> PdfFile
                                                                         │
                     new tab: Tab.pdf = PdfFile, Tab.view = "pdf" <──────┘
```

- **Loaded first.** The document is read and parsed before the tab is created: a PDF that cannot be
  read opens no tab, and the error (of the core or of PDF.js) reaches the caller. At most one tab
  shows a path, also when `open` is called twice before the first read ends (`loads`).
- **Platform.** `PdfService.tabSupported` is the one check: on a mobile system (`getHxPlatformKind`)
  `open` hands the file to the system opener (`open_file`) and returns `null`.
- **Title.** The tab and its header show the file name without folders (`PdfFile.title`), not the
  title of the PDF's metadata; the tooltip of the tab shows the path.
- **Not stored.** The view `pdf` is not one of the `TAB_VIEWS`: the layout of the vault does not keep
  the tab. Like an EPUB tab, it has no history and no *Split right*.

### Who owns what

| Part | File | Lives |
| --- | --- | --- |
| `PdfFile`: path, title, the `PDFDocumentProxy`, the last page and position, the viewer handle | `core/pdf/pdf-file.ts` | as long as the tab shows the PDF |
| `PdfService`: reads through the core, parses, the platform check, the reading position | `core/pdf/pdf.service.ts` | the app |
| `PdfTabsService`: opens PDFs in tabs and owns each document until its tab lets go of it | `core/pdf/pdf-tabs.service.ts` | the app |
| `PdfComponent`: header, keys and `PDFViewer` | `features/pdf/` | while the tab is shown |
| `createPdfLinkService`: what a link of the PDF may do | `core/pdf/pdf-links.ts` | with the viewer |

The tab owns the document. `PdfTabsService` destroys it (`PdfFile.destroy()`, which ends the loading
task and its worker exactly once) when the tab closes in any way (close, close others, close all, a
new layout, a reset) or when a note opens in it; an effect compares the tabs that were given a PDF
with the open tabs of view `pdf`. A document that is loaded but finds no room for a tab
(`MAX_TABS`) is destroyed at once. Switching to another tab only takes the component away: the
viewer goes, the document stays, and the tab opens again at the position it showed.

### The viewer

`PdfComponent` loads the viewer components with `loadPdfViewer()` and builds a `PDFViewer` (no full
viewer application) in an absolutely positioned container:

- every page in one continuously scrolled column; PDF.js draws only the pages near the view;
- the text layer is on (`TextLayerMode.ENABLE`), so text can be selected;
- the annotation layer shows links but no forms (`AnnotationMode.ENABLE` in `PDF_VIEWER_OPTIONS`):
  a form field shows its appearance and is no control; the annotation editor is off;
- the link service is the one of [Links](#links); no scripting manager and no download manager
  are given;
- the icons of the annotation layer (an attachment, a note) are bundled files
  (`imageResourcesPath`, [Bundled files](#bundled-files));
- the scale is *Fit width* (`page-width`) when the pages are ready and again whenever the container
  is resized (a `ResizeObserver`: window, split, side panels), unless the user chose a zoom
  ([Zoom](#zoom));
- on destroy it sets no document on the viewer (rendering stops) and aborts its listeners.

The header is a single line with the title, the button *Highlights* (its menu: [highlights.md](../highlights.md#in-the-pdf-tab)), the page navigation and the zoom group, in the colors
and type of the theme tokens, light and dark; the area around the pages is `--h-surface-frame`. The
pages keep the colors of the PDF, also in the dark theme (no inversion).

![The PDF tab](../../site/public/screenshots/pdf-reader-light.png)

Everything that is colored comes from tokens, so a theme, a snippet or the accent color restyles an
open tab at once: the header and the area around the pages (`--h-*`), the scrollbar
(`scrollbar-color` from `--h-text-muted-color`) and the selected text. PDF.js draws the selection of
a page itself in a fixed blue; `src/pdf-viewer.css` sets it to `--nixe-selection-background`, like
the selection in a note.

### Page navigation

The right of the header shows *Previous page*, the page field, `/ <page count>` and *Next page*
(Helix `hx-button` and `hx-input`):

- the field shows the page at the top of the view (`PdfFile.page`) and follows the scrolling;
- *Previous page* and *Next page* move by one page and are disabled on the first and the last page;
- a page typed into the field opens with Enter or when the field is left (`change`); anything else
  than a whole number from 1 to the page count, and Escape, put the current page back.

### Reading position

Where a PDF was read is saved per PDF and restored when it opens again, also after a restart and on
another machine after a Git sync (`position`, `savePosition`, `flushPosition` of `PdfService`,
#838).

- **Where:** one small JSON file per PDF in `.nixe/pdf/` of the vault (`src-tauri/src/reading.rs`
  with `Kind::Pdf`, commands `read_pdf_position` and `write_pdf_position`), so it travels with Git;
  the PDF itself is never written. A PDF of a further root uses the vault of the window. The file
  name is the one of an EPUB position (`<name>-<hash>.json` of the key `<root>:<path>`,
  `positionKey` and `locateInRoots` in `core/workspace/reading-root.ts`). Nothing in the
  [`.gitignore` block](../vault-git.md#gitignore-block) ignores the folder.
- **Format:** plain JSON `{"root": "<root name>", "path": "<path relative to the root>", "page": 3,
  "offset": 0.25}`. `page` is the 1-based first page in view; `offset`, 0 to 1, is the share of that
  page above the top of the view. There are no pixels and no zoom in it, so the place stays the same
  after a change of the zoom or the width of the window.
- **Write:** atomic (a temporary file, then a rename) and at most 64 KB. Debounced: 1 s after the
  view last moved (`updateviewarea` of PDF.js), and at once when the tab closes or is hidden. It
  never blocks reading; a failed write shows no dialog and the next change writes again. Nothing is
  written before the saved position has been applied, and applying it writes nothing.
- **Read:** once per tab, before the viewer gets the document; a tab shown again opens at the last
  position in view (`PdfFile.position`). A missing, damaged or foreign file (another root or path,
  a page that is no whole number from 1, an offset outside 0 to 1) opens the PDF at its start; a
  page beyond the page count opens the top of the last page (`clampPdfPosition`).
- **Moved or renamed:** the position is not carried along; the PDF opens at its start. Two positions
  after a sync conflict are not merged.

### Outline

The outline panel (right side) lists the bookmarks of the PDF (#840). `OutlineService` has a second
source next to the headings of a note: with a PDF tab active (`TabsService.activePdf`,
`OutlineService.pdf`) `entries` is `readPdfOutline(document)` (`core/pdf/pdf-outline.ts`,
`getOutline()` of PDF.js), read once per document.

- **Show and hide:** the command *Toggle outline panel* (`toggle-outline`, Mod+Shift+L) and the
  *Outline* icon of the right rail work on a PDF tab as on a note: they act on the view that is
  shown, so one click closes the panel also when *Links* is stored. The panel then offers the outline
  only: no Properties, Links or Related (the stored tab is left alone and comes back with a note);
  the script *Result* tab stays where a result exists.
- **List:** the nested entries as a tree, depth as level (at most 5000 entries), with the fold
  buttons and the level buttons of the note outline; folds last while the tab is open (not stored).
  An entry without a title reads *Untitled*. A PDF without an outline shows *No outline*.
- **Click:** an entry with a destination (named or explicit) goes there through the link service
  (`PdfViewerHandle.goToDestination`, `PDFLinkService.goToDestination`). An entry with a web URL
  follows the rule of [Links](#links): `http`, `https` and `mailto` open through the system opener
  (`openablePdfUrl`), every other scheme does nothing; no entry runs a script, a launch action or
  a named action, or navigates the WebView.
- **Current entry:** the entry whose destination page is the greatest one at or before the page at
  the top of the view (`currentPdfEntry`, the later of equals); it follows the scrolling
  (`PdfFile.page`) and is marked as for a note, also through a folded parent. An entry whose
  destination does not resolve to a page is listed but never marked.
- **No bookmark:** unlike a note heading, an entry cannot be bookmarked (no context menu).

### Keys

As in the EPUB tab, the page area (`.viewport`) takes the focus when the tab opens or becomes the
active tab, unless the focus is inside the tab already. The keys act on the whole tab (`onKey`):

| Key | Does |
| --- | --- |
| Page Down, Arrow Right | next page |
| Page Up, Arrow Left | previous page |
| Home, End | first, last page |
| Arrow Up, Arrow Down, Space, Shift+Space | scroll the column natively (a line, a screen) |

A key with Ctrl, Alt or Meta and a key typed into a field (the page field, any `input`,
`textarea`, `select` or `contenteditable`) are left alone. Back after a jump is not offered.

### Find

The command `find` (Mod+F) is enabled on a PDF tab whose viewer is shown, and opens a find bar under
the header (`openFind` of `PdfViewerHandle`; for a note it still calls `Tab.viewer.openFind()`, the
PDF does not go through `Tab.viewer`, whose `topLine` feeds the history). The engine is the
`PDFFindController` of PDF.js, which the component gives the viewer as `findController`; the bar is
Nixe's own and looks and is labelled like the one of the note viewer (`role="search"`, *Previous
match*, *Next match*, *Close find bar*, light and dark).

- **Search:** every keystroke sends a `find` event on the event bus of the viewer; the controller
  highlights every hit (`highlightAll`) and scrolls to the current one. It reads the text of every
  page, so hits on pages that are not rendered yet are counted and reached.
- **Options:** only what the controller supports. The query is matched case-insensitively; *Match
  case* (`Aa`) toggles it. There is no regular expression, no whole-word match, no replace and no
  search across PDFs.
- **Count:** `current / total` from the controller (`updatefindmatchescount`,
  `updatefindcontrolstate`); *No matches* for a query with no hit and for a scan without a text
  layer (zero, no error); nothing while the search runs or the query is empty.
- **Keys:** Enter and Shift+Enter, and *Next match* and *Previous match*, step forward and back and
  wrap around at the ends. Escape and *Close find bar* close the bar, send `findbarclose` (the
  highlights go) and give the focus back to the pages. The page keys do not act while the field has
  the focus.
- **Lifetime:** the bar and the highlights belong to the shown viewer; a tab that is hidden and
  shown again opens with the bar closed.

### Links

`createPdfLinkService` (`core/pdf/pdf-links.ts`) extends the `PDFLinkService` of PDF.js; the
viewer gets it as `linkService`. It holds the link rules of ADR 0013:

- **Inside the document:** a link to a page and a named destination jump there
  (`goToDestination` of PDF.js); the field follows.
- **Out of the app:** an `http`, `https` or `mailto` link opens through the system opener
  (`openUrl` of `@tauri-apps/plugin-opener`, `openablePdfUrl`). Its tooltip shows the URL without a
  user name and password.
- **Nothing:** every other scheme (`ftp`, `tel`, …) gets no `href` and a tooltip *Not opened: …*;
  PDF.js itself drops `file:`, `javascript:` and launch actions.
- **The WebView never navigates:** the service sets no `target` and its click handler always returns
  false, also with a modifier; the component also cancels a click and a middle click
  (`auxclick`) on any link of the annotation layer.
- **No scripts, forms or attachments:** JavaScript actions (open action, document scripts, link and
  field actions) do not run, as scripting is off; form fields are not editable; the service gives no
  attachment content (`getAttachmentContent`) and there is no download manager, so an attachment
  does not open.

The same holds for the links PDF.js makes from URLs in the text: they go through the same
`addLinkAttributes`.

### The handle on `Tab`

`Tab.pdf()` is the `PdfFile`; the PBIs for navigation, zoom, find, the reading position and the
outline extend it:

- `document`: the `PDFDocumentProxy` (page count, outline, pages);
- `page`: the 1-based page at the top of the view, kept while the tab is hidden;
- `position`: the [reading position](#reading-position) to show when the viewer mounts;
- `viewer()`: while the tab is shown, a `PdfViewerHandle` with `page` and `goToPage(n)` (clamped to
  the document); `null` while it is hidden. The navigation of the header and the keys use it;
- `zoom`, `scale`, `zoomIn()`, `zoomOut()` and `fitWidth()`: the [zoom](#zoom), kept while the tab
  is hidden;
- `target`: the highlight a passage link goes to, over the reading position; the viewer takes it
  when it has its pages, `viewer().showTarget()` when it is shown already (#829);
- `viewer().highlights`: the highlight commands on the selection of the pages (#829).

### Styles of the viewer

`pdf_viewer.css` of PDF.js is not part of the initial styles: `angular.json` builds it as the lazy
style bundle `pdf-viewer.css` (`inject: false`) from `src/pdf-viewer.css`, and `loadPdfViewer()`
adds it to the head once, as a same-origin `<link>` (`style-src 'self'`). Its rules sit in the
cascade layer `pdfjs`, so every unlayered style of the app wins over them: its `:root`
`color-scheme`, for example, does not override the one of Helix.

### Zoom

*Fit width* is the default; the user's zoom belongs to the tab (`PdfFile.zoom`, a percentage, `null`
for *Fit width*) and is not stored: a new tab, or a tab opened again, fits the width. `PdfFile.scale`
is the percentage the viewer shows, also while it fits the width (it follows the `scalechanging`
event of PDF.js).

- **Steps and limits.** Zoom in and out go to the next of the fixed steps of `core/pdf/pdf-zoom.ts`
  (25, 33, 50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500 %), counted from the
  current scale, so the first step after *Fit width* is the neighbour of its value. At the end there
  is no next step, and the button is disabled; a width fit beyond the limits never makes a zoom in
  zoom out.
- **Header.** Icon buttons *Zoom out*, *Zoom in* and *Fit width* with a tooltip and an accessible
  name, as the buttons of the EPUB reader, and the percentage between the first two. Each tooltip
  shows the shortcut of its command (`hxTooltipShortcut`, `aria-keyshortcuts`). *Fit width* is an
  `hx-toggle-button`, pressed (`aria-pressed`) while it is the zoom; pressed again it keeps the
  zoom that the fit shows. It follows resizes (above).
- **Commands.** `zoom-in`, `zoom-out` and `zoom-reset` (`core/commands/zoom.commands.ts`, with their
  shortcuts, the native menu and the palette) change only the active PDF while a PDF tab is active
  (`TabsService.activePdf`); *Actual size* returns it to *Fit width*. Without one they change the
  zoom of the notes, as before, and the zoom of the notes never changes while a PDF is zoomed.
- **Wheel.** Ctrl/Cmd + wheel over the PDF, and a pinch on a trackpad, step the zoom around the
  pointer (small deltas add up to one step: 40 px). Over a note beside the PDF tab it zooms the
  PDF while that tab is active (`ViewerComponent.onWheel`).
- **Place.** A zoom keeps the place at the top of the view (PDF.js scrolls to the location it had);
  the wheel keeps the point under the pointer.
- **Status bar.** While a PDF tab is active the zoom item of the status bar shows the percentage of
  the PDF and its *−*, *+* and the click on the percentage (*Fit width*) change the PDF; else it is
  the zoom of the notes. `hx-status-zoom` reports a value, not a button: the item has a step of 1
  and a reset of 0, so `StatusBarComponent.zoomPdf` reads 0 as *Fit width* and a value above or
  below the current scale as the step in that direction.

## Opening a PDF

A file with the extension `.pdf`, in any case (`isPdfPath` in `core/markdown/paths.ts`), opens the
PDF tab (#834, #835):

- **Quick switcher:** [below](#quick-switcher).
- **File tree:** the tree lists PDFs, and folders that hold only PDFs (`BOOK_EXTENSIONS` in
  `src-tauri/src/tree.rs`). A click, also with Alt, opens the tab; a double click adds nothing.
- **Links in the viewer and the editor:** a wikilink, `[[Paper.pdf]]`, also with a root prefix
  (`[[Papers:Paper.pdf]]`) and into a further root, and a Markdown link relative to the note,
  `[Paper](assets/Paper.pdf)`. An embed `![[Paper.pdf]]` stays a link that opens the tab.
- **Missing file:** `File not found: <target>`; a wikilink to a missing PDF creates no note.
- **Everything that opens a vault path:** the file tree, the links, bases, a search hit and the quick switcher
  open a PDF or a book with `ReaderTabsService` (`core/links/`), which picks `PdfTabsService` or
  `EpubTabsService`. Bookmarks,
  backlinks and outgoing links, script results and every other caller of `openPreview`,
  `openInNewTab` or `openPinned` are covered by one guard in `TabsService`, so a PDF is never read as
  text. The guard reaches `PdfTabsService` through the token `PDF_OPENER` (`core/tabs/pdf-opener.ts`,
  provided in `app.config.ts`): `TabsService` does not import it. For the same reason a folder that is opened never shows a PDF as its first page
  (`defaultPage`).

On a mobile system all of these hand the file to the system app (`PdfTabsService.open`, above). Unchanged: a link
to a PDF on the web opens in the system browser, and the `.pdf` badge of a saved link
([links.md](../links.md)) opens in the system app.

Specs: `features/pdf/pdf-links.spec.ts` (viewer, editor, bases, bookmarks),
`features/sidebar/sidebar.component.spec.ts`, `core/links/reader-tabs.service.spec.ts`,
`core/pdf/pdf-tabs.service.spec.ts` (the guard) and the tests of `tree.rs`.

### Quick switcher

The quick switcher lists the PDFs next to the notes (#835), each with its `.pdf` extension and its
folder, ranked by the same matcher (`core/switcher/fuzzy.ts`) over the file name.

- **Source.** `SwitcherService` takes the files that end in `.pdf` (any case) from the list that
  resolves wikilinks (`WorkspaceService.vaultFiles()`, command `list_vault_files`), which leaves out
  gitignored and trashed files. In a workspace it lists every root with the same command, so the
  entries carry their root and `root:name` narrows them; a root that cannot be listed has no PDFs.
- **Open.** `PaletteService.run` calls `ReaderTabsService.open`. Enter and Mod+Enter do the same: a PDF has no
  preview tab and at most one tab, which is opened or focused. On a mobile system the system opener
  takes the file.
- **Recent.** PDFs are not added to the recent notes; with an empty query they follow those.
- Only the quick switcher lists them: `[[` completion and the other note lists stay Markdown only.

## Loader

`core/pdf/pdfjs.ts` is the only module that reaches PDF.js, and only through
`await import("pdfjs-dist/legacy/build/pdf.mjs")`: nothing of PDF.js is in the initial chunks, and a
window without a PDF never loads it. Other code imports the loader, never `pdfjs-dist` (types
excepted).

- `loadPdfViewer()` loads the viewer components (`pdf_viewer.mjs`, which reads the API from the
  `globalThis.pdfjsLib` that `pdf.mjs` sets, so the API loads first) and their style sheet.
- `openPdfDocument(bytes)` parses the bytes and returns the `PDFDocumentProxy` (page count,
  outline, pages). The buffer goes to the worker and is detached. `pdf.loadingTask.destroy()` closes
  the document and its worker.
- Errors are readable: broken bytes give *This file is not a valid PDF: …*, a password-protected
  file *Password-protected PDFs are not supported.*, anything else *The PDF could not be read: …*.
- `PDF_SAFETY` holds the safety options of the ADR, set nowhere else: `useWasm: false` and
  `enableXfa: false` for the document, `enableScripting: false` for the viewer. PDF.js 6.5 has no
  `isEvalSupported` and evaluates no code. Check the option names when `pdfjs-dist` gets a new major
  version.

## Bundled files

The `assets` of `angular.json` copy the files PDF.js loads at run time into `pdfjs/` of the build
output (also of the demo build); `pdfjsAssetUrls(document.baseURI)` points PDF.js at them with
same-origin URLs:

| Output | From `node_modules/pdfjs-dist/` | Option |
| --- | --- | --- |
| `pdfjs/pdf.worker.min.mjs` | `legacy/build/` | `GlobalWorkerOptions.workerSrc` |
| `pdfjs/cmaps/` | `cmaps/` | `cMapUrl` |
| `pdfjs/standard_fonts/` | `standard_fonts/` | `standardFontDataUrl` |
| `pdfjs/wasm/` | the `*_nowasm_fallback.js` of `wasm/` and their licenses | `wasmUrl` |
| `pdfjs/images/` | the `annotation-*.svg` of `legacy/web/images/` | `imageResourcesPath` of the viewer (`pdfjsImagesUrl`) |

No `.wasm` file, no ICC profile (they need wasm), no `pdf.sandbox` and no `quickjs-eval` are copied.

## Content security policy

`connect-src` is `'self' ipc: http://ipc.localhost`: `'self'` lets PDF.js fetch the CMaps and the
fonts from the app. The worker and the decoder fallbacks are scripts of the app, so `script-src`
stays `'self'`; there is no `'wasm-unsafe-eval'`. `src-tauri/tests/it/csp.rs` pins the policy.

In a browser, PDF.js draws a standard font that a PDF does not embed (the Helvetica of the sample
PDF) with the system font of the same name (`useSystemFonts`), so such a page loads no file of
`standard_fonts/`.

## Tests

- `core/pdf/pdfjs.spec.ts` (with `fixtures/vault/assets/doc.pdf` and `fixtures/pdf/protected.pdf`,
  see `fixtures/pdf/README.md`): the loader, the options against the constants of PDF.js, the lazy
  style bundle.
- `core/pdf/pdf.service.spec.ts`: reading through the core, the platform check, reading and
  writing the position (key, debounce, flush, silent failure, damaged and foreign files).
- `core/pdf/pdf-position.spec.ts` and `core/workspace/reading-root.spec.ts`: the format, the
  clamping, the key.
- `core/pdf/pdf-tabs.service.spec.ts`: loaded before the tab, errors, one tab per path, the general
  open functions of `TabsService`, destroyed once on every way a tab closes.
  `core/tabs/tabs.service.spec.ts`: not stored.
- `core/pdf/pdf-links.spec.ts`: the link service on the `PDFLinkService` of PDF.js: the schemes
  that open, the ones that do nothing, no navigation, no attachment, named destinations.
- `core/pdf/pdf-outline.spec.ts`, `core/outline/outline.service.spec.ts` and
  `features/outline/outline.component.spec.ts`: reading, nesting and the current entry of the
  outline, the click, the URL rule, the empty state, folds; `core/shell/panel-state.service.spec.ts`
  the right rail.
- `core/pdf/pdf-zoom.spec.ts` (the steps), `core/commands/zoom.commands.spec.ts` (the commands with
  and without an active PDF) and `features/status-bar/status-bar.component.spec.ts` (the zoom item).
- `features/pdf/pdf.component.spec.ts`: the viewer options, fit to the width, the handle, unmount,
  the page navigation, the keys, the focus, the link service, the zoom buttons, the wheel, a resize
  with a chosen zoom and the reading position (restore, no write before or for it, the last page,
  zoom, flush on close, a tab shown again).
- `e2e/pdf.e2e.ts` (Chromium and WebKit, demo build): the sample PDF renders both pages with
  selectable text under the policy of `tauri.conf.json` (set as a `<meta>` policy), with no CSP
  violation and no console error; the pages fit the width after a resize; a second open focuses
  the tab; previous, next, the page field and the keys; Mod+F finds text of both pages, steps with
  wrap-around, shows zero for no hit and closes without highlights. With `fixtures/pdf/links.pdf` (see
  `fixtures/pdf/README.md`, served by the fake backend): internal links and named destinations
  jump, `http`, `https`, `mailto` and a URL in the text reach the opener, every other scheme, a
  launch action and the JavaScript actions do nothing, no form control, the attachment does not
  open, and the page never navigates, opens a window or downloads.
  Zoom by command and wheel keeps the place and the zoom of the notes; the picture of the tab is
  the view `pdf-reader` of `pnpm screenshots`.
- `features/pdf/pdf.component.spec.ts` (`find`): the controller on the viewer, the bar and its
  labels, the events for typing, Enter, Shift+Enter, the buttons, the case, the counts and zero,
  closing.
- `core/switcher/switcher.service.spec.ts` and `core/commands/palette.service.spec.ts`: the PDFs in
  the quick switcher.
- `src-tauri/tests/it/csp.rs`: the policy.
- Highlights (#829): the specs listed in [highlights.md](../highlights.md#in-the-pdf-tab).
- The tests of `reading.rs` (the `.nixe/pdf/` folder next to `.nixe/epub/`) and of `git/status.rs` (the
  `.gitignore` entries keep both folders in Git).
