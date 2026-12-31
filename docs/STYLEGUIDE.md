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
- An exception to a lint rule for UI is an entry with a reason in `scripts/lint/helix-allow.json`.
- The border or fill of a control has 3:1 against its surface in both themes. `pnpm e2e e2e/a11y.e2e.ts` checks it on every scanned screen with the check of Helix; a finding that stays is an entry of `e2e/contrast-baseline.json` with its reason ([demo.md](frontend/demo.md#contrast-of-controls)).

## Settings page

- The settings tab is helix's `hx-settings-view` (#730): its search above the tree of groups and pages, its breadcrumb and its rows. nixe adds no search, layout or row CSS; a setting is a helix `HxSettingItem`, a row with a component of its own a `custom` item with `keywords`.
- A page has untitled or titled sections (helix `HxSettingsSection`); search results are helix's.

## Dialogs

The width of an `hx-dialog` is its `size`, never `width`; a dialog whose content fits no class says why in a comment.

| Dialog type | `size` |
| --- | --- |
| Confirmation or short message | `sm` |
| Form of a few fields, or a field with a list of matches | `md` |
| Wide form, table or compare view | `lg` |

## UX rules

- The Git view speaks plain language ("3 changes not saved yet"); branch details are secondary text or a tooltip, and raw error text sits under `Details`.

## Cross-platform

- An action of the app is a `Command` in the `CommandRegistry` (`src/app/core/commands/`), so the palette, the native menu and the user's own shortcuts reach it ([frontend](frontend/README.md#commands-and-the-command-palette)).
- On the phone, commands and lists of pages are `hx-grouped-list`s with an icon per command (the drawer, the narrow settings, #1460). Back and the large title are the shell's (`largeTitle`, `edgeSwipe` of `hx-mobile-shell`): the large title only on the list of the settings, the edge swipe only where there is a back button, and there the left edge does not open the drawer.

## Deviations

When a change touches a file listed there or needs a new deviation, read [styleguide/deviations.md](styleguide/deviations.md): one row per deviation from the base guide, each with its reason.
