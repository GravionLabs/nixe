# Themes and appearance

Make Nixe look the way you like: light or dark, roomy or compact, your fonts, your colors. For more, write a few lines of CSS.

<Screenshot src="settings-appearance-dark.png" light="settings-appearance-light.png" alt="The settings page Appearance with the theme Light, Dark or System, the density Comfortable or Compact, the UI font family and size, and below it the zoom, text font, text size and code font of the notes" caption="Most of the look is on one page: Settings → Appearance." />

## The basics

Open **Settings → Appearance & Behavior → Appearance** (`Ctrl/Cmd+,`).

| Setting | Choices |
|---|---|
| **Theme** | **Light**, **Dark** or **System**, which follows your computer. The command **Cycle theme (system, light, dark)** switches without the settings |
| **Density** | **Comfortable**, or **Compact** for more on the screen |
| **UI font family**, **UI font size** | The font of menus, lists and buttons, 10 to 24 px |
| **Text font**, **Code font** | The fonts of your notes and of code, as a list: `Inter, sans-serif` |
| **Text size** | The size of the note text in px, 10 to 24 |
| **Accent color** | The color of links, buttons and the active entry, like `#4f46e5` |

Empty fields keep the default. A font list names fonts installed on your computer; the first one found is used.

## Zoom

The zoom makes the notes bigger or smaller, not the menus.

| To | Do this |
|---|---|
| Zoom in | `Ctrl/Cmd+=`, or **+** in the status bar |
| Zoom out | `Ctrl/Cmd+-`, or **−** in the status bar |
| Back to 100 % | `Ctrl/Cmd+0`, or run **Actual size** |
| Set an exact value | **Zoom** in the settings, in percent |

The **Text size** is multiplied by the zoom: 14 px at 150 % shows as 21 px.

## Themes and CSS snippets

A **theme** is a CSS file that changes the whole look. A **snippet** is a small CSS file for one change. You can have one theme and any number of snippets.

<Screenshot src="settings-toolbar-dark.png" light="settings-toolbar-light.png" alt="The section Themes and snippets with Custom theme None, the accent color #4f46e5 and the path of the themes and snippets folder, and below it the section Toolbar with four buttons and other commands to add" caption="Themes, snippets and the toolbar, further down the Appearance page." />

1. Look up **Themes and snippets folder** in the settings. It shows where the files go.
2. Put a theme into its folder `themes/`, a snippet into `snippets/`. The file must end in `.css`.
3. Choose the theme under **Custom theme**. Each snippet shows as a switch with its file name; turn it on.

A change to a file shows within a few seconds, without a restart. The folder belongs to the app on this computer, not to a vault: your theme holds in every vault.

## A snippet to copy

Save this as `snippets/reading.css` and turn on **reading**:

```css
/* Wider notes, a serif font and warmer paper */
:root {
  --nixe-content-width: 760px;
  --nixe-note-text: Georgia, "Times New Roman", serif;
  --nixe-line-height: 1.7;
  --h-content-background: #fffdf7;
}

/* The same in dark mode */
.app-dark {
  --h-content-background: #14161a;
}
```

## What a snippet can set

Set the variables on `:root`. A color for dark mode goes on `.app-dark` as well, like in the example.

| Variable | What it changes |
|---|---|
| `--nixe-font-text` | The font of the app and of the notes |
| `--nixe-note-text` | The font of the notes only |
| `--nixe-font-mono` | The font of code, in the note, the editor and the terminal |
| `--nixe-line-height` | The line height of the notes, for example `1.5` |
| `--nixe-content-width` | The widest a note gets, for example `980px` |
| `--nixe-content-padding-x`, `--nixe-content-padding-top`, `--nixe-content-padding-bottom` | The room around the note |
| `--nixe-radius` | How round the corners are |
| `--nixe-accent` | The accent color |
| `--nixe-link-color` | Links in the note |
| `--nixe-selection-background` | Selected text |
| `--nixe-highlight-color` | Highlights in books, PDFs and saved links |
| `--nixe-added-color`, `--nixe-removed-color` | Added and removed lines in the history |
| `--nixe-graph-node`, `--nixe-graph-edge`, `--nixe-graph-group-1` … `--nixe-graph-group-8` | The colors of the [graph](./graph) |
| `--nixe-term-bg`, `--nixe-term-fg` | The background and the text of the terminal |
| `--h-content-background` | The background of the note and the panels |
| `--h-surface-frame` | The frame around the panels: toolbar and status bar |
| `--h-text-color`, `--h-text-muted-color` | Text, and the paler secondary text |
| `--h-content-border-color` | Borders |

The order is: Nixe, then the theme, then the snippets, then the settings **Accent color**, **Text font**, **Code font** and **Text size**. So a snippet can fine-tune a theme, and the settings win over both.

## Customize the toolbar

The toolbar at the top right has a button for some commands. Choose which:

1. Open **Settings → Appearance & Behavior → Appearance** and scroll to **Toolbar**.
2. Under **Toolbar buttons**, move a button with the arrows up and down, or remove it with **×**.
3. Under **Other commands**, press **Add** beside a command. It goes to the end.

**Reset** brings back the four buttons Nixe starts with: **New note**, **Open today's daily note**, **Bookmark the note (or remove it)** and **Toggle terminal**. The message that follows offers **Undo**.

When the window is narrow, the buttons that do not fit move into **More actions** (`⋯`).

## Good to know

- Obsidian themes and snippets do not work in Nixe: they are written for the inside of Obsidian. Copy their colors and fonts into a Nixe snippet with the variables above. See [Coming from Obsidian](./obsidian).
- A theme or snippet cannot run programs, but it can hide parts of the app. If something is gone, turn the snippet off or set **Custom theme** to **None**.
- Files larger than 2 MB, hidden files and files that are not plain text are left out.
