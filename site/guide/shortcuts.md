# Keyboard shortcuts

Every command of Nixe can run from the keyboard. These are the keys it starts with; you can change each of them.

<Screenshot src="settings-shortcuts-dark.png" light="settings-shortcuts-light.png" alt="The Shortcuts page of the settings: the commands from A to Z, each with its key or Not set" caption="Every command can get a shortcut on the Shortcuts page." />

`Ctrl/Cmd` means `Ctrl` on Windows and Linux and `Cmd` on macOS. `Alt` is `Option` on a Mac.

## Find any command

You do not need to learn the list below. Press `Ctrl/Cmd+P` for the **command palette**, type a few letters, for example `zoom`, and press `Enter`. The palette shows the shortcut of each command beside its name, and so do the tooltips of the activity bar.

## Navigate

| Command | Keys |
|---|---|
| Command palette | `Ctrl/Cmd+P` |
| Quick switcher | `Ctrl/Cmd+O` |
| Search vault | `Ctrl/Cmd+Shift+F` |
| Find in note or PDF | `Ctrl/Cmd+F` |
| Back | `Ctrl/Cmd+[` |
| Forward | `Ctrl/Cmd+]` |
| Focus file tree | `Ctrl/Cmd+Shift+E` |
| Filter file tree | `Ctrl/Cmd+Alt+F` |
| Focus note | `Ctrl/Cmd+Shift+N` |
| Focus panel | `Ctrl/Cmd+Shift+I` |
| Open settings | `Ctrl/Cmd+,` |

## Notes and files

| Command | Keys |
|---|---|
| New note | `Ctrl/Cmd+N` |
| Open today's daily note | `Ctrl/Cmd+Shift+D` |
| New link | `Ctrl/Cmd+Alt+N` |
| Open file | `Ctrl/Cmd+Shift+P` |
| Open folder | `Ctrl/Cmd+Shift+O` |
| Reload | `Ctrl/Cmd+R` |
| Print | `Ctrl/Cmd+Alt+P` |
| Highlight selection (in a book, a PDF or a saved link) | `Ctrl/Cmd+Shift+H` |

In the editor, `Ctrl/Cmd+S` saves at once. It also saves a base in its YAML view and the [vault configuration](./vault-config).

Keys and mouse for [several cursors](./editor#several-cursors) in the editor:

| Does | Keys |
|---|---|
| Add a cursor | `Alt+click` |
| Select a column | `Alt+Shift+drag` |
| Add a cursor above or below | `Ctrl/Cmd+Alt+Up`, `Ctrl/Cmd+Alt+Down` |
| Add the next occurrence to the selection | `Ctrl/Cmd+D` |
| Go back to one cursor | `Escape` |

`Tab` indents a list item or the selected lines and `Shift+Tab` outdents them. To leave the editor with the keyboard, press `Escape`, then `Tab`. See [Indent lists](./editor#indent-lists).

## View

| Command | Keys |
|---|---|
| Toggle source mode | `Ctrl/Cmd+E` |
| Toggle reading view | `Ctrl/Cmd+Alt+E` |

## Panels and views

| Command | Keys |
|---|---|
| Toggle sidebar | `Ctrl/Cmd+B` |
| Toggle backlinks panel | `Ctrl/Cmd+Shift+B` |
| Toggle outline panel | `Ctrl/Cmd+Shift+L` |
| Show bookmarks | `Ctrl/Cmd+Alt+M` |
| Show bases | `Ctrl/Cmd+Alt+B` |
| Show links | `Ctrl/Cmd+Alt+L` |

## Git

| Command | Keys |
|---|---|
| Sync with the remote | `Ctrl/Cmd+Shift+S` |

See [Git sync](./git-sync).

## Tabs

| Command | Keys |
|---|---|
| New tab | `Ctrl/Cmd+T` |
| Keep tab open | `Ctrl/Cmd+Alt+K` |
| Close tab | `Ctrl/Cmd+W` |
| Reopen closed tab | `Ctrl/Cmd+Shift+T` |
| Next tab | `Ctrl+Tab` |
| Previous tab | `Ctrl+Shift+Tab` |

`Ctrl+Tab` is `Ctrl` on a Mac too.

*Reopen closed tab* brings back the tab you closed last, where it was; press it again for the ones
before. The list lasts until you quit Nixe or open another folder.

## Zoom

| Command | Keys |
|---|---|
| Zoom in | `Ctrl/Cmd+=` |
| Zoom out | `Ctrl/Cmd+-` |
| Actual size | `Ctrl/Cmd+0` |

## Terminal

| Command | Keys |
|---|---|
| Toggle terminal | `` Ctrl/Cmd+` `` |
| Reference the note in the terminal | `Ctrl/Cmd+Alt+R` |

See [The terminal](./terminal).

## Change a shortcut

1. Press `Ctrl/Cmd+,` and open **Shortcuts** under **Appearance & Behavior**. It lists every command from A to Z.
2. Type part of the name, for example `print`, into **Search settings** to find it fast.
3. Click the key button of the command. It says **Press the new shortcut…**
4. Press the keys. `Esc` cancels.
5. Choose **Save**. If another command has these keys, Nixe says **Also used by …; saving removes it there.**

Beside each command:

| Button | Does |
|---|---|
| **Remove** | The command keeps no shortcut. The button then says **Not set** |
| **Reset** | Brings back the key Nixe started with. Shows only for a key you changed |

A command without a shortcut, for example **Move file to…** or **Toggle related notes panel**, gets one the same way.

These commands for [daily, weekly and monthly notes](./daily-notes#weekly-and-monthly-notes) start without a shortcut:

| Command | Opens |
|---|---|
| **Open previous daily, weekly or monthly note**, **Open next daily, weekly or monthly note** | The nearest note of the same kind before or after the open one |
| **Open this week's note**, **Open this month's note** | The note of the current week or month |
| **Open the week of this note** | The weekly note of the open daily note |
| **Open the month of this note** | The monthly note of the open daily or weekly note |

### Which keys work

| Works | Does not work |
|---|---|
| `Ctrl/Cmd`, `Alt` or `Shift` with a letter, digit or sign, for example `Ctrl/Cmd+Alt+J` | A key without `Ctrl/Cmd`, `Alt` or `Shift`, except `F1` to `F24` |
| `F1` to `F24` alone | `Ctrl/Cmd` with `C`, `X`, `V`, `A`, `Z`, `Q`, `H` or `M`: copy, paste, quit and the other keys of the menu |
| On a Mac, `Ctrl` as a key of its own: `Ctrl+Alt+J` | On a Mac, `Cmd` and `Ctrl` together; on Windows and Linux, the Windows key |

## Fixed keys of the Links view

The [Links view](./web-links) has keys of its own, which you cannot change. The page **Shortcuts** lists them under **Links view (fixed keys)**:

| Keys | Does |
|---|---|
| `Ctrl/Cmd+V` | Save the copied URL as a link |
| `N` | Open New link |
| `/` | Go to Search for Links |
| Arrow keys | Select a card or row |
| `Ctrl/Cmd+A` | Select all shown links |
| `Enter` | Open the selected link |
| `O` | Open the original page of the selected link |
| `E` | Edit the selected link |
| `F2` | Edit the title of the selected link |
| `R` | Mark the selected link read or unread |
| `P` | Pin or unpin the selected link |
| `M` | Move the selected link to a collection |
| `C` | Copy the URL of the selected link |
| `Delete` | Delete the selected links |

## Good to know

- Your shortcuts are stored on this computer and hold in every vault. They are not part of a vault, so they do not travel with Git sync.
- The menu of the app shows the changed keys too.
- The commands of saved searches get no shortcut, because they differ from vault to vault.
- A shortcut with `Ctrl/Cmd+Alt` also answers to `AltGr` on a German keyboard: `AltGr+M` runs **Show bookmarks** and types nothing.
- The global shortcut that opens the capture window from anywhere on the desktop is a setting of its own: **Settings → Vault → Capture → Global shortcut**.
