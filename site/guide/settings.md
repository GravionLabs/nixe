# Settings

The settings change how Nixe looks and works. This page tours them page by page, so you know where to look.

<Screenshot src="settings-appearance-dark.png" light="settings-appearance-light.png" alt="The settings in a tab: the search field and the tree of groups and pages on the left, the page Appearance on the right with Theme, Density, the UI font and the zoom and fonts of the notes" caption="The settings open in a tab (demo vault)." />

## Open and search

1. Press `Ctrl/Cmd+,`, run **Open settings**, or click the gear at the bottom of the activity bar.
2. Pick a page in the tree on the left, or type into **Search settings**.

The search looks at the names, the descriptions and the page titles. It keeps the pages that match and marks the settings it found. Try `sync`, `font` or `daily`. **No settings match.** means there is nothing with that word.

A change counts at once. There is no **Save** button, except where a page says so.

## Appearance & Behavior

### Appearance

| Setting | What it does |
|---|---|
| **Theme** | **Light**, **Dark** or **System**, which follows your computer |
| **Density** | **Comfortable** or **Compact**: how much room lists and buttons take |
| **UI font family**, **UI font size** | The font of menus, lists and buttons |
| **Zoom** | The size of the notes in percent. 100 is the actual size |
| **Text font**, **Text size**, **Code font** | The fonts of the notes and of code |
| **Custom theme**, **Accent color**, snippets | Your own colors and CSS. See [Themes and appearance](./themes) |
| **Toolbar buttons** | The commands with a button in the toolbar. See [Themes and appearance](./themes#customize-the-toolbar) |

### Panels

| Setting | What it does |
|---|---|
| **Show the sidebar** | The file tree of the vault |
| **Git status in the file tree** | Marks changed, added and new notes with a letter and a color |
| **Files hidden in the file tree** | File name patterns, separated by commas, for example `*.log`. Search and links still find these files |
| **Show all files** | Shows the hidden files too |
| **Show the backlinks panel**, **Show the outline panel** | The panels on the right |
| **Formatting toolbox** | The formatting buttons at the bottom of the editor |

### Shortcuts

Every command with its key. Click a key to change it. See [Keyboard shortcuts](./shortcuts#change-a-shortcut).

## Editor

### Editor

| Setting | What it does |
|---|---|
| **LaTeX math** | Shows `$…$` and `$$…$$` as formulas |
| **Wrap lines in code blocks** | Wraps long lines instead of scrolling sideways |
| **Pair brackets and quotes** | Types the closing bracket, quote or backtick for you and wraps a selection. See [Editor](./editor) |
| **Show line numbers** | Numbers every line of the file in the editor, in source mode and live preview. Off by default. See [Editor](./editor#line-numbers) |
| **Open notes in a preview tab** | A click opens a note in a preview tab that the next click replaces. Off: every note gets a tab that stays |
| **Link preview** | Shows a note when you point at a link to it: **Only with ⌘/Ctrl held** or **Always** |
| **Default view for notes** | **Live preview**, **Source** or **Reading** for a new tab |
| **Properties in document** | The properties above the text: **Visible**, **Folded** or **Hidden** |

### Export and print

| Setting | What it does |
|---|---|
| **Page break before top-level headings** | Each `# Heading` starts a new page |
| **Dark look** | Exports and prints with the dark colors |
| **Page size** | A4, Letter and others |

See [Export](./export).

## Vault

### Files and links

The top of the page shows what the open vault sets: the folder of new notes, the attachment folder, the link format, the templates and the daily notes. These come from the vault configuration; change them there (see [below](#what-belongs-to-the-vault)).

| Setting | What it does |
|---|---|
| **Template folder**, **Daily notes folder**, **Daily notes date format**, **Daily notes template** | Used only when the vault sets none of its own |
| **Leave out of the vault health report** | Folders, separated by commas |
| **Write bookmarks into the vault** | Keeps the bookmarks in the vault, so they sync with it |
| **Leave an embed when extracting** | Extracting a selection or a heading leaves `![[note]]` instead of `[[note]]` |

### Vault

| Setting | What it does |
|---|---|
| **Shrink photos and scans in the inbox** | A photo or a scanned PDF dropped into the inbox becomes a small JPEG, so Git stays small |
| **Skills** → **Update vault skills** | Updates the [skills](./skills/) of the vault in a terminal tab. Needs the terminal and Node.js |
| **Agent for skills** | Which agent the button *Copy call* of the Skills view writes for |
| **Vault configuration** → **Edit vault configuration…** | Opens the [folder roles and the vault configuration](./vault-config) |
| **Folder roles** | Lists the roles of the vault and marks a role whose folder is missing |

### Capture

| Setting | What it does |
|---|---|
| **Global shortcut** | Opens the capture window from anywhere on the desktop. Empty turns capture off |
| **Save captures to** | **Today's daily note** or **A new note in the inbox folder** |
| **Inbox folder**, **Inbox note template** | Where a new capture note goes and what it looks like |

With a global shortcut set, Nixe stays in the tray when you close its window. Quit it there.

### Locations and Plugins

**Locations** holds names for folders on this computer, such as `Books`, for [workspaces](./vault-config#several-folders-in-one-window). **Plugins** lists the plugins of the vault and turns them on for this computer. In the desktop app, **Add plugin…** copies a plugin from a folder you choose into the vault; it is off until you turn it on. **Remove** moves a plugin and its settings to the trash of the vault after a question. They run in the desktop app only; see [Plugins](./obsidian#plugins).

## Sync & Tools

### Sync

| Setting | What it does |
|---|---|
| **Access token** | Your GitHub token, kept in the keychain of the system |
| **GitHub Enterprise host**, **GitHub Enterprise client ID** | Only for a GitHub Enterprise server |
| **Commit author name**, **Commit author email** | Used when the Git settings of the vault name nobody |
| **Sync automatically**, **Sync every (minutes)** | Saves and syncs on a timer |
| **Sync when the window gets focus**, **Sync when quitting** | More moments to sync |
| **Warn when the repository exceeds (MB)** | The Git view names the largest attachments above this size |
| **Review branch prefix** | Branches with this prefix wait for your [review](./changes). Empty turns the review off |

See [Git sync](./git-sync) for good values.

### Terminal

| Setting | What it does |
|---|---|
| **Enable terminal** | The [terminal](./terminal) below the note. Off until you confirm |
| **Open the terminal with** | What the first terminal of a vault runs: the main agent, or a plain shell |
| **Main agent** | The agent of the first terminal and of the agent button. One that is not installed is marked |

### Agent scripts

| Setting | What it does |
|---|---|
| **Folder triggers** | Lets trusted [scripts](./agent-scripts) run when files arrive in their folder. Off: no script runs without you |
| **Triggered runs per script per day** | 1 to 96. Files over the limit wait |

## General

| Page | Setting | What it does |
|---|---|---|
| Language | **Language** | **System**, **English** or **Deutsch**. Applies after a restart; **Restart now** does it at once |
| About | **Version** | The running version of Nixe |
| About | **Release notes** | What each version changed. **Show release notes**, also a command of the palette, reads them from GitHub when you open them; without a network it links to the releases page. After an update Nixe says once that it was updated and offers **What's new**: the changes since the version you had. The notes are English |
| About | **Log folder**, **Log level**; on a phone **Show log** and **Copy log** instead of the folder; on the iPhone and iPad also **Share log** | Where the log file is and how much it records. Useful for a bug report |

## What belongs to the vault

Almost every setting belongs to the app on this computer: it holds in every vault you open and does not travel with Git sync. A few things belong to the vault instead. They are stored in the vault folder, so they are the same on every computer and for everyone who works in it:

| Stored in the vault | Where you change it |
|---|---|
| Language of the notes, folder roles, new-note folder, templates, daily notes | **Vault → Vault → Edit vault configuration…** ([guide](./vault-config)) |
| **Shrink photos and scans in the inbox** | **Vault → Vault** |
| Bookmarks, when **Write bookmarks into the vault** is on | **Vault → Files and links** |
| The plugins of the vault (but whether one is on is decided per computer) | **Vault → Plugins** |

| Stored on this computer only | Why |
|---|---|
| **Access token** | Kept in the keychain of the system, never in the vault |
| **Locations** | Folder names differ from computer to computer |
| Shortcuts, toolbar, theme, fonts and all the other settings | They are your taste, not the vault's |

An example: a vault for school writes its notes in German and keeps the subjects in the folder `Fächer`. That is part of the vault, in its configuration:

```json
{
  "language": "de",
  "folders": {
    "subjects": "Fächer"
  }
}
```

You read the notes in dark mode with a zoom of 125. That is yours: a classmate who clones the vault gets the German notes and the folder, and keeps her own look.

## Good to know

- Some pages show only where they can work. **Terminal** and **Agent scripts**, for example, are missing where there is no terminal.
- **Reset** beside a shortcut, or at the end of **Toolbar buttons**, brings back what Nixe started with.
