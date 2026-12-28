# EPUB reader

A book opens as a tab with the view `epub` (ADR [0009](../adr/0009-epub-reader-foliate-js-sandbox-and-storage.md)). The tab shows the table of contents at the side and the book, paged or scrolled. Opening a book from a link and the file tree is described below. The book follows the theme and the zoom of the app (see below).

## Parts

| Part | What it does |
| --- | --- |
| `core/epub/epub.service.ts` | `load(path)` reads the bytes with the Rust command `read_epub` (vault or open roots only) and parses them with foliate-js `makeBook`. It also keeps the reading mode (`paginated` or `scrolled`) in `localStorage` and the reading position (see below). |
| `core/epub/epub.ts` | The book type, the title of a book and the table of contents as a tree (`tocTree`, `visibleToc`, `tocPath`). |
| `EpubTabsService.open(path)` (`core/epub/epub-tabs.service.ts`) | Reads the book first (a book that cannot be read opens no tab), then opens a tab with the view `epub`; the tab that shows the book already is focused. The tab title is the book title. The tab is not stored with the layout. |
| `features/epub/` | `EpubComponent`: the header (see below), the table of contents, the `<foliate-view>`, the turn zones, the progress line and the highlights (see below). |

## Header

At the left, a button hides and shows the table of contents (see below). Next to it the header shows the title of the book, then the label of the table of contents entry that holds the reading position, muted. The label comes from the `relocate` event of the view, so it follows page turns; a position outside the table of contents, or an entry without a label, shows none. A title or label that is cut off with an ellipsis has the full text as a tooltip.

The mode switch at the right is an `hx-select-button` of two icon options, *Paged* and *Scrolled*, each with a tooltip, an accessible name and `aria-pressed`; the active one is highlighted by the component, and the pressed one stays (`allowEmpty` is off). Specs: `features/epub/epub.component.spec.ts`; the picture is `epub-reader` of `pnpm screenshots`.

## Table of contents

The list looks and behaves as the outline panel: an `hx-list` of Helix list rows, with the fold button and the styles of the tree in `shared/panel/tree-list.css`, used by both.

- **Rows:** one line each; a label that is too long ends in an ellipsis and is the tooltip (`title`) in full. Deeper levels are indented and muted. Font size, hover (`--h-surface-hover`) and the current entry are those of the list row.
- **Current entry:** the entry that holds the reading position has the accent bar at the left (`--h-primary-color`, drawn by the list row) and `aria-current="location"`. The entry foliate-js reports wins over another one with the same href.
- **Folding:** an entry with children has a fold button. All are unfolded when a book opens. When the position moves into another entry, that entry and the ones above it unfold; page turns within it leave the folds alone. While a folded entry hides the position, it has the mark.
- **In view:** a new entry of the position is scrolled into view (`block: "nearest"`).
- Specs: `core/epub/epub.spec.ts`, `features/epub/epub.component.spec.ts`.

### Width and visibility

- **Resize:** the [splitter](README.md#splitters) between the table of contents and the book (`features/panel-resizer` with `side="left"`) is dragged, or moved with the arrow keys (Shift for larger steps), Home and End. The width is 140 to 480 px (default 220) and leaves the book at least 240 px; a narrower reader shows less without changing the stored width (`core/panel/panel-width.ts`).
- **Hide:** the icon button *Table of contents* in the header (tooltip with the same text as its label; `aria-pressed` carries the state) takes the list and its edge away, and the book takes the full width. The command `toggle-epub-toc` (*Toggle table of contents of the book*, registered by `ShellService`, only in a book tab) does the same from the command palette or a shortcut of the user; it has no default shortcut and no menu item. The folds stay; when the list shows again, the current entry is scrolled into view.
- **Kept:** `epubTocWidth` and `epubTocVisible` of `SettingsService`, one for all books of a vault, stored in the settings file and in the vault state as soon as they change.
- **Reading position:** the book is not opened again; foliate-js lays the pages out for the new width and stays on the text that was in view.
- Specs: `core/panel/panel-width.spec.ts`, `features/panel-resizer/panel-resizer.component.spec.ts`, `features/epub/epub.component.spec.ts`, `core/workspace/workspace.service.spec.ts`, `core/shell/shell.service.spec.ts` and `e2e/epub.e2e.ts` (the position in a long chapter).

## Opening a book

A link to a file with the extension `.epub` opens the reader tab instead of the system app (`isEpubPath` in `core/markdown/paths.ts`):

- a wikilink, `[[Books:Title.epub]]`: the root prefix and the vault are resolved as for a note (`WorkspacesService.resolveLink`, so a link into another root works);
- a Markdown link, `[Title](Books/Title.epub)`, relative to the note as for every local link;
- a click in the file tree (also with Alt; a double click has nothing more to do).

The viewer and the editor do the same. A book that does not exist shows `File not found: <target>`, as a missing Markdown link does, and a wikilink to a missing book creates no note. A book that cannot be read shows the error of the reader. A PDF opens the PDF tab ([pdf.md](pdf.md#opening-a-pdf)); every other file that is not Markdown or a base keeps opening in the system app. Specs: `features/epub/epub-links.spec.ts` and `features/sidebar/sidebar.component.spec.ts`.

## Books from the web

A link to `https://…/book.epub` (a Markdown link or a plain URL; the path must end in `.epub`, `isRemoteEpubUrl`) opens the reader as well, in the viewer and the editor. `EpubTabsService.open` hands the URL to the Rust command `download_epub` (`epub.rs`, `ureq`), which saves the book in `books/` of the app data directory and returns that path; the tab then shows the local file. The CSP `connect-src` stays closed: the WebView never fetches the book.

- **Where:** `books/` of the app data directory, never a vault or a git folder. The file is `<name>-<hash of the URL>.epub`, so a URL maps to one file. `read_epub` accepts this folder as a further root.
- **Reuse:** a book that is there is opened without a request, so the second open does not download. Delete the file to fetch it again.
- **Limits:** only `https` (redirects too, `https_only`), 60 s in total, 50 MB (`Content-Length` and the bytes read). A response that is no EPUB (a ZIP whose first entry is not the stored `mimetype` `application/epub+zip`) is refused. The file is written under a temporary name and renamed, so a failed download leaves nothing. A refusal shows its message like any book error and opens no tab.
- **Position:** a downloaded book is outside every root, so its reading position is not saved.
- Tests: `epub.rs` (a local test server), `core/epub/epub-tabs.service.spec.ts`, `features/epub/epub-links.spec.ts`. The demo build answers `download_epub` with the sample book.

## Reading position

The CFI of the visible text is saved per book and restored when the book opens again (`position`, `savePosition`, `flushPosition` of `EpubService`).

- **Where:** one small JSON file per book in `.nixe/epub/` of the vault (`src-tauri/src/reading.rs`, commands `read_epub_position` and `write_epub_position`), so it travels with git; nothing is written next to the book. A book outside the vault (a further root) uses the vault of the window.
- **Format:** plain JSON `{"root": "<root name>", "path": "<path relative to the root>", "cfi": "epubcfi(…)"}`. The file name is the last part of the key and a hash of it (`<name>-<hash>.json`); the content names the book, so a file of another book is never used.
- **Write:** debounced (1 s after the last page turn) and at once when the tab closes. It never blocks reading; a failed write shows no dialog and the next position change writes again. The relocation that restores a position writes nothing.
- **Read:** a missing or damaged file, or a position of a book that moved or was deleted, is ignored and the book opens at its start. Specs: `core/epub/epub.service.spec.ts`, `features/epub/epub.component.spec.ts` and the tests of `reading.rs`.

## Theme and zoom

The book follows the app: `bookCss(colors, dark, zoom)` (`core/epub/epub.ts`, no DOM) builds the CSS (page, text, link and selection colors, the override of the text colors of the book, `color-scheme`, and the font size as `zoom` percent of the size of the book) and `EpubComponent` hands it to foliate-js (`renderer.setStyles`), which injects it as a `<style>` into every chapter frame.

**Colors.** A chapter frame cannot read the CSS variables of the app, so `EpubComponent` reads their computed values on its host element (`getComputedStyle`) and passes them on. A custom theme, a snippet and the accent color ([theming.md](../theming.md)) therefore reach the book too.

| Token | In the book | Fallback for an empty value, light / dark (`BOOK_COLORS`) |
|---|---|---|
| `--h-content-background` | Background, as of a note | `#ffffff` / `#1e1f22` |
| `--h-text-color` | Text | `#1f2328` / `#dfe1e5` |
| `--nixe-link-color` | Links | `#0b57d0` / `#8ab4f8` |
| `--nixe-selection-background` | Selected text | the fallback link color at 30% |

**Text colors of the book (#621).** The text of the book has the text color of the theme, links have the link color; colors of a `<style>` of a chapter or of a `style` attribute do not show. There is no setting to keep them. The rules set `color: inherit !important` on the elements of the body (also on `::before`, `::after`, `::first-letter` and list markers) and take their background color away, so no light highlight stays under light text. These keep their colors:

- images and SVG;
- the backgrounds of tables (table, caption, columns, row groups, rows and cells); their text has the theme color;
- an element with a background image, with its text color. CSS cannot select it, so `keepBackgroundImages` marks it (`data-nixe-keep-colors`) when a chapter loads. Elements inside it follow its color.

Fonts, sizes and weights of the book stay. The rules weigh as much as an id (`:not(#_)`), so an `!important` class rule of the book loses; an `!important` in a `style` attribute or in a rule with an id still wins.

In paged mode foliate-js paints the margins around the frame itself, with the background a chapter had when it loaded; the CSS sets `--theme-bg-color`, which foliate-js takes instead.

In the browser tests, `dark` runs only the two tests of the book colors (a custom theme and the accent
color, the text color of the theme; tag `@theme`, in `e2e/theme-epub.e2e.ts`); the tests of
`e2e/epub.e2e.ts` run in `light` and `webkit`, and in `dark` only before a release ([demo.md](demo.md)).

**Restyle.** An effect on `SettingsService.dark()` and `zoom()` and a `MutationObserver` on the document head (the `<style>` elements of theme, snippets and settings) and on the attributes of `<html>` (`.app-dark`) build the CSS again. Only a CSS that differs is set; then the reader goes back to the last position (`goTo` with the CFI of the visible text), so it stays on the text it read although the pages reflow.

The CSS is inline style, allowed by `style-src 'unsafe-inline'`; the stylesheets of a book stay blocked (no `blob:` in `style-src`). Specs: `core/epub/epub.spec.ts`, `features/epub/epub.component.spec.ts` and `e2e/theme-epub.e2e.ts` (with `fixtures/books/colors.epub`); the picture is `epub-reader` of `pnpm screenshots`.

## Layout

`EpubComponent` sets the layout attributes of the foliate-js renderer before the first text shows (`bookLayout` in `core/epub/epub.ts`):

| Attribute | Paged | Scrolled |
|---|---|---|
| `max-inline-size` (widest column) | `720px`, the line width | `720px` |
| `max-column-count` | `2` | `1` |
| `margin` (above and below) | `--nixe-content-padding-top` (`32px`) | the same |
| `gap` (beside the text) | `--nixe-content-padding-x` (`40px`; the mobile layout: `--nixe-book-padding-x`, `40px`) beside and between the columns | the same beside the column |

- **Columns:** foliate-js uses the second column when the room for the text is wider than 720px and the stage is not taller than wide; else there is one. The columns are centered in the stage. A chapter that fits into one column leaves the second one empty, as a printed page does.
- **Gap:** foliate-js takes it as a percentage of the stage, so a `ResizeObserver` on the stage sets it again when the width changes (at most 20%). The padding tokens are read as `px` or `rem`; another unit takes the default. A theme or a snippet that changes them reaches the open book. There is no setting for the line width or the number of columns.
- **Resize:** foliate-js lays the pages out again and stays on the text that was in view.
- **Clipping:** the chapter frame is wider than the stage in paged mode. The stage clips it (`overflow: hidden`, `contain: strict`) and has the background of a note, so nothing of the book shows outside and nothing behind it shows inside. Text of another view at the right edge of the reader (#622) was not reproduced in Chromium; check by hand on WebKitGTK when the reader changes.

Specs: `core/epub/epub.spec.ts`, `features/epub/epub.component.spec.ts` and `e2e/epub.e2e.ts` (with `fixtures/books/long.epub`: the columns at two widths, the position after a resize).

## Turning pages and progress

- **Turn zones (paged mode only):** two zones over the left and right edge of the stage turn the page back and forward. They are icon buttons of the page, outside the chapter frame, so no event of the frame is needed. The arrow shows on hover and keyboard focus, the cursor is a pointer. They are reached with Tab and named *Previous page* and *Next page* (also the tooltip). They are `--h-space-8` wide, which stays in the margin beside the text. Size and arrow are [deviations from the style guide](../STYLEGUIDE.md#deviations). Scrolled mode has none.
- **Progress line:** under the book, in both modes: the label of the current chapter (as in the header) and the progress through the whole book in percent (`fraction` of the `relocate` event: the share of the book up to the end of the visible page, by the size of the chapters; rounded), muted, in the font size of the status bar. It is empty until the first position.
- A seek bar to jump to a position does not exist.
- Specs: `features/epub/epub.component.spec.ts`, `e2e/epub.e2e.ts`.

## Highlights

A selected passage is highlighted with *Highlight selection* (`Mod+Shift+H`) or *Highlight
selection with comment*, and *Edit highlight comment* and *Remove highlight* act on the highlight
that the selection overlaps (#823). The commands are in the palette only while a book tab is active;
they run on the reader of that tab (`Tab.epubReader`, set by `EpubComponent`). Highlights are stored
in `.nixe/highlights/` of the vault and drawn over the text in `--nixe-highlight-color`; a
fixed-layout book and a book outside every root get none. The behavior, the messages and the
invariants are in [highlights.md](../highlights.md#in-the-epub-reader).

### Menus (#824)

The same actions are in menus (`HxMenu`, popup; `EpubComponent`):

- **Right click on a selection:** *Highlight* and *Highlight with comment*.
- **Right click or click on a highlight:** its comment (*No comment* when it has none, not an entry
  to choose), *Edit comment* and *Remove highlight*. A right click on a selection that overlaps a
  highlight shows both groups. A click that ends a selection or follows a link opens nothing.
- **Header button** *Highlights* (icon button, tooltip and accessible name, `aria-haspopup`, reached
  with Tab and Enter): *Highlight*, *Highlight with comment*, *Edit comment* and *Remove
  highlight* for the current selection, through the commands above, which say why nothing happens
  without a selection or highlight. After a separator, *Create note from highlights* writes or
  updates the note of the highlights of the book and opens it
  ([highlights.md](../highlights.md#note-of-the-highlights), #826).
- **Otherwise** a right click is the one of the engine. A fixed-layout book and a book outside every
  root have no frame menu (as no highlights).

The `contextmenu` and `click` listeners sit on the document of each chapter frame (the `load` event
of the view); the point is moved by the position of the frame to the coordinates of the app, and a
click hits a highlight when it lies in a client rect of its range.

| Engine | Right click, click | Header button |
|---|---|---|
| Chromium, WebView2 | works (`e2e/epub.e2e.ts`, project `light`; `dark` before a release) | works |
| WebKit (WebKitGTK, macOS; Playwright 1.65.1, build 2388) | none: the frame without `allow-scripts` delivers no events (bug 218086), and `allow-scripts` is never added | works |
| Playwright's WebKit of 1.66.1 (build 2413) | a click on a highlight opens the menu, as in Chromium | works |

Where no events arrive, the header menu is the way. Both Playwright builds report WebKit 27.2, so
the version number does not tell which WebKitGTK or macOS WebKit delivers events; the WebKit
behavior is not checked on either by hand yet. The first click on a highlight opens the menu at the
pointer: a second click without a pause (a driver's double click) lands on the menu while it opens
and selects nothing, so `e2e/epub.e2e.ts` holds each of the two clicks for 100 ms there.
The picture is `epub-highlight-menu` of `pnpm screenshots`.

## Keys

Page down, Arrow right, Arrow down and Space turn to the next page; Page up, Arrow left, Arrow up and Shift+Space turn back. In scrolled mode foliate-js scrolls and moves on to the next chapter at the end. The keys work with the focus anywhere in the reader tab (the book, the table of contents, the header). Space on a button or a link activates it, and keys with Ctrl, Alt or Meta or typed into a field are left alone.

`EpubComponent` listens on its host and gives the focus to the book area (`.reader`, without scrolling):

- when the book has opened, when its tab becomes the active one and after a jump from the table of contents;
- when a chapter frame takes it (a click into the text). WebKit delivers no events to a frame without `allow-scripts` (see below), so the focus must not stay there. The component sees this as a `blur` of the app window with the focus on the `<foliate-view>`, or, at a further click in WebKit, as a `blur` of `.reader` with no focused element. A text selection in the book stays.

The listener on the document of each chapter frame stays for engines that deliver its events (Chromium, WebView2). The keys of a frame do not reach the shortcuts of the page, so a key bound to a command (`CommandRegistry.findByKey`, e.g. `Mod+Shift+H`) runs that command there; the other keys turn the page as above. In WebKit the focus is on the reader, whose keys reach the shortcuts of the page.

`e2e/epub.e2e.ts` presses the keys without focusing anything first, in Chromium and in the `webkit` project. Playwright's WebKit is not the WebKitGTK of the app: after a change to the focus handling, check by hand in `pnpm tauri dev` on Linux: open a book and press Arrow right; click into the text and press Arrow left; double click a word (it stays selected) and press Arrow right.

## Sandbox

foliate-js renders each chapter in an `iframe` with a `blob:` URL. Upstream gives the frame `sandbox="allow-same-origin allow-scripts"`, because of a WebKit bug with events. Nixe takes `allow-scripts` out with the pnpm patch `patches/foliate-js@1.0.1.patch`, so a script or an `onclick` of a book never runs. The CSP (`frame-src blob:`, `script-src 'self'`) is the second line.

- `src/app/features/epub/foliate.spec.ts` fails when the patch is not applied.
- `e2e/epub.e2e.ts` opens `fixtures/books/script.epub` (an inline script and an `onclick`) in Chromium and proves that neither runs and that the frame has no `allow-scripts`.
- When Renovate raises foliate-js, the patch has to be made again (`pnpm patch foliate-js`); the two tests above fail until it is.
- The WebKit bug 218086 says events do not reach a frame without `allow-scripts`. Check the keys (above) and the touch gestures in the book on WebKitGTK and macOS WebKit when the reader changes.

## Demo and tests

The demo build answers `read_epub` with `fixtures/books/sample.epub` (`src/demo/nixe/book.ts`). With `ng serve` and the demo build `window.__nixeDev.openEpub(path)` opens a book (the links and the file tree open books as well); the release build has no such function. Specs: `core/epub/*.spec.ts`, `core/tabs/tabs.service.spec.ts`, `features/epub/*.spec.ts` and the e2e test.
