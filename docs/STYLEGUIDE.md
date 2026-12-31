Extends: node_modules/@gravionlabs/helix-ui/styleguide/STYLEGUIDE.md

# UI style guide

Binding for every UI change. Read the base guide named above first (`pnpm install` puts it there), then this file. This file holds only the rules of Nixe and its deviations; where it says nothing, the base applies. A deviation not listed here needs a reason in the PR.

## Tokens

- A look that a theme or snippet may change is a `--nixe-*` variable of `src/styles.scss`, listed in [theming.md](theming.md). Colors behind these variables are `--h-*` tokens (exceptions: [Deviations](#deviations)).

## Typography and spacing

- Note text in the live preview, source mode and reading view takes its size from `--nixe-note-font-size`; headings, code and widgets in the note use `em`, so they scale with it and with the editor zoom.

## Editor and reader surfaces

- A widget of the live preview takes the background and text size of the note around it.
- The reading view takes its width and padding from `--nixe-content-width` and `--nixe-content-padding-*`; only `styles.scss` overrides them for the mobile layout.
- The EPUB reader follows the app's theme colors, light or dark scheme and zoom through `bookCss` ([epub.md](frontend/epub.md)).
- The PDF tab takes its header and the area around the pages from the theme tokens, light and dark; the pages keep the colors of the PDF ([pdf.md](frontend/pdf.md)).
- The formatting toolbox floats centered 16 px above the bottom edge of its editor pane, wraps into rows and never covers the line being typed: the editor reserves its height below the text. It is an `hx-toolbar` whose center area holds small `hx-button`s with icon, tooltip and, where a format applies, `aria-pressed` ([editor.md](frontend/editor.md#formatting-toolbox)).
- A change made in the properties UI keeps key order, comments and the formatting of the other frontmatter keys.

## Panel layout

- The window is one `hx-app-shell`: toolbar, activity bar, sidebar with the chosen view, main area, right panel, right rail, status bar.
- The right panel holds what belongs to the open note, as tabs (Outline, Properties, Links, Related), and *Result* while an agent script has one; *Result* shows without an open note too.
- The right rail (`hx-activity-bar`, small, in `slot="activity-end"`) stays at the right edge while the panel is closed. It shows with an open note or PDF, or a script result. An icon opens the panel on its view, switches to it, or closes the panel when it is the shown one; no icon is marked while the panel is closed. The toolbar has no buttons for the views of the panel.
- The toolbar never cuts a button off. When the window is too narrow, its command buttons move into the "…" menu, the last of the chosen list first, and form the first group of that menu; they come back at the same width. Back, forward, the path, pinned scripts, the view modes, properties and "…" never leave, and the note name keeps 12 characters while a button can still leave.
- A diff or a review opens as a tab of the main area; the sidebar renders no diff of a history version or a suggestion.
- The right panel is 180 to 640 px wide (default 280) and leaves the note at least 320 px beside the rail; in a narrower window it overlays the note left of the rail (`src/app/core/panel/panel-width.ts`).
- A resizable area has the Helix splitter (`hx-splitter`), never a handle of its own ([Splitters](frontend/README.md#splitters)).

## Components

- Git, Changes, Review and History are built from `src/app/shared/panel/` (section, note row, status icon, empty state).
- `pnpm lint` (helix-lint) rejects raw controls in templates and hex, rgb and hsl colors and off-scale font sizes in CSS; an exception is an entry with a reason in `scripts/lint/helix-allow.json`.
- The colors of a control are Helix's: the app sets no background, border or text color token of one (`pnpm lint` rejects it).
- The border or fill of a control has 3:1 against its surface in both themes. `pnpm e2e e2e/a11y.e2e.ts` checks it on every scanned screen with the check of Helix; a finding that stays is an entry of `e2e/contrast-baseline.json` with its reason ([demo.md](frontend/demo.md#contrast-of-controls)).

## Settings page

- The settings tab is helix's `hx-settings-view` (#730): its search above the tree of groups and pages, its breadcrumb and its rows. nixe adds no search, layout or row CSS; a setting is a helix `HxSettingItem`, a row with a component of its own a `custom` item with `keywords`.
- A page has untitled or titled sections (helix `HxSettingsSection`); search results are helix's.

## Dialogs

The width of an `hx-dialog` is its `size`, never `width`; a dialog whose content fits no class says why in a comment. `src/app/helix-overlays.spec.ts` lists the size of each dialog.

| Dialog type | `size` | Dialogs |
| --- | --- | --- |
| Confirmation or short message | `sm` | None as an `hx-dialog`: a question goes through `HxConfirmationService` or the native `ask` ([Deviations](#deviations)) |
| Form of a few fields, or a field with a list of matches | `md` | *New vault*, *Vault profiles*, *Save vault as profile*, *Clone vault*, *Set folder role*, *Add folder to workspace*, *New link*, name of a link collection, *Move collection*, comment of a highlight, palette, note composer, name and inputs of a script, run of a skill, dialog of a plugin, rename of a note on a phone, *Rename tag* |
| Wide form, table or compare view | `lg` | *Compare* (version on disk and editor text), *Merge the two versions*, trust of a script (frontmatter and prompt), check of the profiles of a Git repository, files offered by folder triggers, third-party licenses, release notes |

## UX rules

- The Git view speaks plain language ("3 changes not saved yet"); branch details are secondary text or a tooltip, and raw error text sits under `Details`.

## Cross-platform

- An action of the app is a `Command` in the `CommandRegistry` (`src/app/core/commands/`), so the palette, the native menu and the user's own shortcuts reach it ([frontend](frontend/README.md#commands-and-the-command-palette)).
- On the phone, commands and lists of pages are `hx-grouped-list`s with an icon per command (the drawer, the narrow settings, #1460). Back and the large title are the shell's (`largeTitle`, `edgeSwipe` of `hx-mobile-shell`): the large title only on the list of the settings, the edge swipe only where there is a back button, and there the left edge does not open the drawer.

## Deviations

| Base rule | This project | Reason |
| --- | --- | --- |
| STYLEGUIDE.md, Cross-platform: a desktop app picks the shell by `getHxPlatform()`, never by window width | `app.component` renders the mobile shell instead of the desktop shell on iOS (`detectPlatform`, which takes a Mac user agent with touch for an iPad) and in a window narrower than 600 px (`isMobileLayout`); the width rule stays only for the web and demo build ([ADR 0021](adr/0021-a-mobile-shell-of-its-own-for-the-iphone-and-the-ipad.md)) | #122 asks for the switch on narrow viewports: the web and demo build run in a phone browser, where `getHxPlatform()` does not say iOS. The Tauri window has a `minWidth` of 600 px (`src-tauri/tauri.conf.json`), so on the desktop only the platform switches |
| STYLEGUIDE.md, Cross-platform and Components: a phone uses `hx-bottom-bar`; use the Helix component before you build one | The mobile shell is `hx-mobile-shell` with `[bottomBar]="false"`; in its bottom slot floats Nixe's own note bar `app-note-bar` (`src/app/features/note-bar/`, `hx-button`s and an `hx-select-button` in an element with `role="toolbar"`) ([ADR 0021](adr/0021-a-mobile-shell-of-its-own-for-the-iphone-and-the-ipad.md)) | #1404 asks for a floating pill with back, the view modes as a segmented control, zoom and more; `hx-bottom-bar` is a full-width row of items without a disabled state or a segmented control |
| components.md: the look and size of a Helix component are its own, the app does not restyle its internals | `styles.scss` gives the drawer of `hx-mobile-shell` the width `min(22rem, 85vw)` and its body the full height | The shell has no input for the width, and its 20rem cut off the sections of `app-mobile-drawer`; the body has only a minimum height, so the footer of the drawer would not sit at the bottom and a section would not scroll alone (#1411) |
| components.md: the look and size of a Helix component are its own, the app does not restyle its internals | `mobile-drawer.component.css` removes the side padding of the options of the drawer's `hx-select-button` | Eight sections (#1624, #2107) do not fit the drawer of a phone with it: the last one was cut off, and the component has no input for the padding |
| components.md, Reuse before building: no CSS rule on an `.hx-*` class that changes its look | `status-bar.component.ts` changes the shrinking of the start group of `hx-status-bar` and of its items and `hx-status-update`, and their display, overflow and line height, so that the items with a text end in an ellipsis | Helix 23.17.0 sets `white-space: nowrap`, does not shrink button items and shrinks the start group below its content, so the items overlap in a narrow window (#1909); the status bar has no input for this |
| STYLEGUIDE.md, Typography: `font-size` is a `--h-font-size-*` step | App base and note text use `--nixe-font-size` and `--nixe-note-font-size` | Themes, snippets and the setting *Text size* change them ([theming.md](theming.md)) |
| forms.md, Path pickers: a file or folder path is chosen, not typed, with a file dialog | The folder and file fields of the vault configuration form are `hx-auto-complete`s: picked from the folders or files of the vault, or typed | The system dialog does not work on iOS and picks paths outside the vault; a role may name a folder or file that does not exist yet ([vault-config.md](frontend/vault-config.md#the-form)) |
| STYLEGUIDE.md, Typography: UI text is `--helix-font-sans`, code `--helix-font-mono` | `--nixe-font-text`, `--nixe-note-text` and `--nixe-font-mono` | Themes and the settings *Text font* and *Code font* change them ([theming.md](theming.md)) |
| STYLEGUIDE.md, Typography: `font-size` is a `--h-font-size-*` step | The wordmark of the start screen is 44 px | A display size above the type scale (`scripts/lint/helix-allow.json`) |
| STYLEGUIDE.md, Typography: `font-size` is a `--h-font-size-*` step | The dot of a folder with changed notes is 8 px | A fixed-size icon glyph (`scripts/lint/helix-allow.json`) |
| components.md, Button size: the app sets no height, padding or font size on a control | The two turn zones of the EPUB reader (icon `hx-button`s) are as high as the book and `--h-space-8` wide (`epub.component.css`) | A click zone covers the whole edge of the book and stays in the margin beside the text ([epub.md](frontend/epub.md#turning-pages-and-progress)); Helix has no click-zone component |
| STYLEGUIDE.md, Components: hover and focus states are the component's, the app draws no state itself | The arrow of a turn zone of the EPUB reader shows only on hover and keyboard focus (`epub.component.css`) | The arrow stays out of the page while reading (#624); `hx-button` cannot hide its icon at rest |
| dialogs.md, Default focus: a dialog without a field starts on its primary action | The check of the profiles of a Git repository (`repository-review.component.html`) starts on Cancel | A security check (ADR 0020): a stray Enter must not put texts into use that agents follow and nobody read |
| STYLEGUIDE.md, Tokens: no literal colors, sizes or shadows in app CSS | `src/styles.scss` has literal danger and terminal colors, shadows and font sizes | The terminal colors are Poimen's ([terminal.md](frontend/terminal.md)), xterm paints them itself; the other literals are older than the guide and frozen in `stylelint-suppressions.json` |
| STYLEGUIDE.md, Cross-platform: every action is a native control and works from the keyboard | In the Graph tab, panning, orbiting, zooming, hovering, the node menu and opening a node need a pointer (drag, wheel, move, click on the canvas); *Fit* and the 2D/3D switch are controls | The nodes are pixels of one WebGL canvas, not controls, and #1227, #1228 and #1229 ask for pointer input only. No note depends on the graph: the *Quick switcher* (Mod+O) opens each one from the keyboard ([graph.md](frontend/graph.md)) |
| STYLEGUIDE.md, Cross-platform: every action is a native control | The nodes of the mind map tab and their fold marks are SVG elements: the nodes form a `tree` that takes the arrow keys, Home, End, Enter and Space | The tab draws its own SVG tree (#1234, decided by the owner); Helix has no component for a drawn tree ([mind-map.md](mind-map.md)) |
| STYLEGUIDE.md, UX rules: an irreversible action asks through `HxConfirmationService` | Most confirmations use the native `ask` dialog of Tauri | Open: why the native dialog? |
| ux-rules.md, Confirm or undo: no question before a reversible action | Merge, extract, rename and move ask first, although they offer Undo | Open: why ask before an action that can be undone? |
| platform.md, Platform switch: `providePlatform()` and `getHxPlatform()`, no `navigator.userAgent` | Shortcut and "reveal" labels, the layout and the text size read `navigator.userAgent` (`detectPlatform`) | Open: why the user agent? |
| platform.md, Platform switch: the app reads no `navigator.userAgent` or `navigator.platform` to set the platform | `providePlatform()` gets the value of `detectAppOs()`, which reads the user agent and `navigator.maxTouchPoints` to set `ios` on an iPad | The iPad's WKWebView names a Mac and `detectHxOs()` says `macos`; goes away with [helix#1613](https://github.com/GravionLabs/helix/issues/1613) |
