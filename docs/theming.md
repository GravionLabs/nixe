# Themes and CSS snippets

The look of Nixe is adjustable with plain CSS. Nothing here needs a restart: a theme switches at once and a changed file is read again within a few seconds.

## Where the files live

In the app config directory (**Settings → Appearance & Behavior → Appearance → Themes and snippets folder** shows the path):

| Folder | What | Active |
|---|---|---|
| `themes/*.css` | A theme. | One at a time, chosen under *Custom theme*. |
| `snippets/*.css` | A small change. | Each one switched on and off on its own. |

Both folders are created on the first start. The name of the file without `.css` is its name in the settings. Hidden files, files above 2 MB and files that are not UTF-8 are ignored.

The order is: app styles, theme, snippets, then the settings *Accent color*, *Text font*, *Code font* and *Text size*. A later rule wins over an earlier one of the same specificity, so a snippet can refine a theme and the settings refine both. A chosen *Text size* and *Limit reading width* off use `:root:root:root`, so they also win over the mobile layout (and over a more specific rule of a theme or snippet).

Obsidian themes and `.obsidian/snippets/` are **not** loaded. They target Obsidian's DOM and class names (`.workspace-leaf`, `.markdown-preview-view`, …), which Nixe does not have. Copy the colors and fonts you want into a Nixe theme using the variables below.

## Variables

Set them on `:root`:

```css
:root {
  --nixe-font-text: "Inter", sans-serif;
  --nixe-content-width: 760px;
}
```

### Nixe variables

| Variable | Default | What |
|---|---|---|
| `--nixe-font-text` | system UI font | Font of the app and the rendered note. |
| `--nixe-font-mono` | system monospace | Font of code in the rendered note, the editor and the terminal. |
| `--nixe-font-size` | `14px` | Base font size of the app. |
| `--nixe-note-font-size` | `14px` | Size of the note text in the live preview, the source mode and the reading view. The editor multiplies it with the zoom. Headings, code and widgets use `em` and scale with it. The setting *Text size* (10 to 24 px) sets it when it differs from `14px`, also in the mobile layout (on the phone `14px` and `17px` mean not chosen). On the phone (iOS, or a viewport up to 600 px) the class `.nixe-mobile` on `<html>` raises it to `17px`, sets the Helix font sizes to at least 15 px and a floor of 44 px (`min-height`, `min-width`) on buttons, list rows, tabs and file tree rows (`--nixe-row-height`); one override in `styles.scss`, no media queries in components. |
| `--nixe-label-size-xs` | `11px` | Size of the small labels of lists and hints (bookmarks header, key hints, diff headings). `15px` on the phone. |
| `--nixe-label-size` | `12px` | Size of the labels of bars, the empty state and the diff. `15px` on the phone. |
| `--nixe-label-size-md` | `13px` | Size of the rows of the bookmarks list. `15px` on the phone. |
| `--nixe-line-height` | `1.5` | Line height of the rendered note. |
| `--nixe-note-text` | `var(--nixe-font-text)` | Font of the rendered note only. |
| `--nixe-radius` | `6px` | Corner radius. |
| `--nixe-content-width` | `980px` (`46rem` in the mobile layout) | Maximum width of the rendered note; in a narrower pane the note takes the width of the pane, also in live preview with a wide table (#1345). Settings › Appearance › *Limit reading width* off sets it to `none` (#1410). |
| `--nixe-content-padding-x` | `40px` (`16px` in the mobile layout) | Left and right padding of the note. The mobile override of the width and this padding wins over a `:root` rule of a theme. |
| `--nixe-book-padding-x` | unset (`40px` in the mobile layout) | Space beside the text of a book; unset, the book takes `--nixe-content-padding-x`. |
| `--nixe-content-padding-top` | `32px` | Top padding of the note. |
| `--nixe-content-padding-bottom` | `80px` | Bottom padding of the note. |
| `--nixe-accent` | `var(--h-primary-500)` | Accent color. The setting *Accent color* sets it and the `--h-primary-400` to `--h-primary-700` shades. |
| `--nixe-link-color` | `var(--nixe-accent)` | Links in the note. |
| `--nixe-selection-background` | accent at 30% | Selected text. |
| `--nixe-active-background` | accent at 12% | Background of the active entry of a list (file tree, Bases, Links, Bookmarks, Git, History), as in the activity bar; not the selected page, collection and tag of Links, which take `--nixe-selected-row-background`. |
| `--nixe-selected-row-background` | accent at 30% | Background of the selected row of the file tree and of the selected page, collection and tag of Links. |
| `--nixe-active-indicator-color` | `var(--h-primary-color)` | Color of the bar at the leading edge of the active entry. |
| `--nixe-active-indicator-width` | `3px` | Width of that bar. |
| `--nixe-highlight-color` | amber 400 (`--h-amber-400`) | A highlight in a book, drawn at 50 % opacity over the text (`--overlayer-highlight-opacity` of `epub.component.css`), and in the reader text of a link note (`mark.nixe-highlight` of `viewer.component.css`), and in a PDF, at 50 % opacity under the text layer (`src/pdf-viewer.css`) ([highlights.md](highlights.md)). |
| `--nixe-callout-radius` | `var(--nixe-radius)` | Corners of callouts. |
| `--nixe-added-color` | light `--h-green-800`, dark `--h-green-300` | Added lines in the compare, review and merge views, and the icon of a new note. |
| `--nixe-removed-color` | light `--h-red-800`, dark `--h-red-300` | Removed lines in the compare, review and merge views, and the icon of a deleted note. |
| `--nixe-danger-color` | `#c0392b` | Destructive and error text in settings. |
| `--nixe-graph-background` | `--h-content-background` | Background of the Graph tab ([graph.md](frontend/graph.md)). |
| `--nixe-graph-node` | `--h-text-muted-color` | The notes of the graph, and in a colored graph those without a group color. |
| `--nixe-graph-edge` | 65 % `--h-text-muted-color` on `--h-content-background` | The links of the graph. The defaults follow the color scheme; to set other colors per scheme, use `:root` and `.app-dark`, as the [colors](#colors) below. |
| `--nixe-graph-current` | `--h-text-color` | The ring around the open note in the graph. |
| `--nixe-graph-accent` | `--nixe-accent` | The links of the hovered note in the graph, drawn wide over the others. |
| `--nixe-graph-group-1` | blue 600, dark 400 | Color of group 1 of the graph. |
| `--nixe-graph-group-2` | orange 600, dark 400 | Color of group 2 of the graph. |
| `--nixe-graph-group-3` | green 600, dark 400 | Color of group 3 of the graph. |
| `--nixe-graph-group-4` | purple 600, dark 400 | Color of group 4 of the graph. |
| `--nixe-graph-group-5` | red 600, dark 400 | Color of group 5 of the graph. |
| `--nixe-graph-group-6` | teal 600, dark 400 | Color of group 6 of the graph. |
| `--nixe-graph-group-7` | yellow 600, dark 400 | Color of group 7 of the graph. |
| `--nixe-graph-group-8` | pink 600, dark 400 | Color of group 8 of the graph. |
| `--nixe-term-bg`, `--nixe-term-fg` | off-white / dark gray, swapped in the dark scheme | Background and text of the terminal. |
| `--nixe-term-cursor` | the text color | Cursor of the terminal. |
| `--nixe-term-selection-bg`, `--nixe-term-selection-fg` | blue / the text color | Selected text of the terminal. |
| `--nixe-term-ansi-0` … `--nixe-term-ansi-15` | per scheme | The ANSI colors, black to white and then the bright ones. Set the terminal colors on `:root` and `.app-dark`, as the [colors](#colors) below. |

The icons of a changed and of a renamed note have no variable of their own: they take `--h-amber-800` and `--h-blue-700` in the light scheme, `--h-amber-300` and `--h-blue-300` in the dark one.

### Colors

Every color of the app and of the note is a Helix token, `--h-*`, defined for the light scheme on `:root` and for the dark one on `.app-dark` (on `<html>`). Override them in the same way:

```css
:root { --h-content-background: #fffdf7; }
.app-dark { --h-content-background: #14161a; }
```

| Variable | What |
|---|---|
| `--h-content-background` | Background of panels and the note. |
| `--h-surface-frame` | Frame around the panels (toolbar, status bar). |
| `--h-surface-hover` | Hover and selected rows. |
| `--h-text-color`, `--h-text-muted-color` | Text and secondary text. |
| `--h-content-border-color`, `--h-border-panel`, `--h-border-divider` | Borders and dividers. |
| `--h-primary-color`, `--h-primary-contrast-color` | Primary action and the text on it. |
| `--h-primary-50` … `--h-primary-950` | The accent scale. |
| `--h-surface-0` … `--h-surface-950` | The neutral scale. |
| `--h-message-error-background`, `--h-message-error-border-color` | Error messages. |

The code highlighting and the Markdown colors (`.markdown-body`) come from the GitHub styles, scoped by `:root:not(.app-dark)` and `:root.app-dark`. Override them with a rule of equal or higher specificity, for example `:root .markdown-body blockquote { … }`.

### Spacing

The spacing of the note is `--nixe-content-width` and `--nixe-content-padding-*`, its line height `--nixe-line-height`, the corners `--nixe-radius`. The paddings of the Helix components (buttons, lists, dialogs) are the `--h-*` tokens such as `--h-form-field-padding-x` and `--h-list-option-padding`. The width of the sidebar is a setting of the app (drag its edge), not CSS.

## From Obsidian

| Obsidian | Nixe |
|---|---|
| `--font-text`, `--font-text-theme`, `--font-interface` | `--nixe-font-text` |
| `--font-monospace`, `--font-monospace-theme` | `--nixe-font-mono` |
| `--font-text-size` | `--nixe-font-size` |
| `--line-height-normal` | `--nixe-line-height` |
| `--file-line-width` | `--nixe-content-width` |
| `--radius-s`, `--radius-m` | `--nixe-radius` |
| `--interactive-accent`, `--color-accent` | `--nixe-accent` |
| `--text-accent`, `--link-color` | `--nixe-link-color` |
| `--text-selection` | `--nixe-selection-background` |
| `--background-primary` | `--h-content-background` |
| `--background-secondary` | `--h-surface-frame` |
| `--background-modifier-hover` | `--h-surface-hover` |
| `--background-modifier-border` | `--h-content-border-color` |
| `--text-normal` | `--h-text-color` |
| `--text-muted`, `--text-faint` | `--h-text-muted-color` |
| `--background-modifier-error` | `--h-message-error-background` |

Selectors do not map: Nixe renders the note in `.markdown-body` (GitHub's Markdown CSS), not in `.markdown-preview-view`.

## Safety

The settings *Accent color*, *Text font* and *Code font* are checked before they are used: a color must be `#rgb` or `#rrggbb`, a font list may not contain `;`, braces, comments or `url(`. Themes and snippets are your own CSS and run with the rights of any stylesheet: they cannot run scripts, but they can hide parts of the app.
