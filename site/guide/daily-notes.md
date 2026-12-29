# Daily notes, templates and capture

A note for each day, notes that start from a template, and a small window that catches a thought from anywhere on your computer.

<Screenshot src="start-dark.png" light="start-light.png" alt="The start page of a vault with the cards Open the daily note (Saturday 21 November, Ctrl+Shift+D), New note, Quick switcher and New link, and the recent note Home" caption="The start page opens today's note with one click (demo vault)." />

## Today's note

Press `Ctrl/Cmd+Shift+D`, run **Open today's daily note**, or click **Daily note** (the calendar) in the activity bar. Nixe opens the note of today and creates it first if it does not exist yet.

<Screenshot src="daily-note-dark.png" light="daily-note-light.png" alt="The daily note 2026-11-21 open in its tab: the heading with the date, two bullet points with links to Projects/Nixe and Ideas, and the tag daily; in the file tree the folder Daily with the note, and the calendar in the activity bar marked" caption="Today's note, opened from the activity bar (demo vault)." />

| Command | Opens |
|---|---|
| **Open today's daily note** | Today's note |
| **Open previous daily, weekly or monthly note** | The nearest daily note before the open one |
| **Open next daily, weekly or monthly note** | The nearest daily note after the open one |

Previous and next skip the days without a note. When the open note is not a daily note, they start from today. With a [weekly or monthly note](#weekly-and-monthly-notes) open, they go to the weekly or monthly note before or after it.

### Where the daily notes go

Set it in the vault configuration: run **Edit vault configuration…** and fill in **Folder of daily notes**, **Format of daily notes** and **Template of daily notes** (see [Vault configuration](./vault-config)). What the vault configuration does not set comes from **Settings → Vault → Files and links**.

Without any setting, daily notes go to the top of the vault and are named like `2026-12-09.md`.

The format uses these letters:

| Letters | Gives |
|---|---|
| `YYYY` | 2026 |
| `MM` / `M` | 03 / 3 |
| `MMMM` / `MMM` | March / Mar |
| `DD` / `D` | 09 / 9 |
| `Do` | 9th |
| `dddd` | Monday |
| `WW` / `W` | the ISO week, 09 / 9 |
| `GGGG` | the year that week belongs to: 1 January 2027 is in week 53 of 2026 |
| `[text]` | the text as it is |

For weekly notes, use `GGGG-[W]WW`, not `YYYY-[W]WW`: around New Year the two years differ.

These letters follow the **language** of the [vault configuration](./vault-config): German for `de`, else English.

| Letters | English | German |
|---|---|---|
| `ww` / `w` / `wo` | the week, starting on Sunday; week 1 holds 1 January: 09 / 9 / 9th | the ISO week, starting on Monday: 09 / 9 / 9. |
| `gggg` / `gg` | the year that week belongs to: 2026 / 26 | the same, for the German week |
| `e` | the day of the week, Sunday is 0 | the day of the week, Monday is 0 |
| `L` | 03/09/2026 | 09.03.2026 |
| `LL` | March 9, 2026 | 9. März 2026 |
| `LT` | 2:30 PM | 14:30 |

The English `L` has slashes, so in the format of daily notes it makes folders.

A `/` makes folders, so a format like this keeps one folder per month:

```text
YYYY/MM/YYYY-MM-DD
```

The note of 9 December 2026 is then `2026/12/2026-12-09.md`. Nixe creates the folders.

## Weekly and monthly notes

Besides the daily note you can keep one note per week and one per month. Run **Open this week's note** or **Open this month's note** in the command palette, on the computer and on the phone. Nixe creates the note first if it does not exist yet; an existing note is opened as it is.

From an open note you get to the notes around it:

| Command | With this note open | Opens |
|---|---|---|
| **Open the week of this note** | A daily note | The weekly note of that day |
| **Open the month of this note** | A daily or weekly note | The monthly note of that day, or of the first day of that week |
| **Open previous daily, weekly or monthly note** | A weekly or monthly note | The nearest weekly or monthly note before it |
| **Open next daily, weekly or monthly note** | A weekly or monthly note | The nearest weekly or monthly note after it |

The first two create the note if it does not exist yet; previous and next skip the weeks and months without a note. None of these commands has a shortcut; you can [give each one](./shortcuts#change-a-shortcut).

Nixe knows a weekly or monthly note by its folder and its name. The name must be exactly what the format makes, and the format needs a year and a week, or a year and a month. For weeks, use `gggg-[W]ww` or `GGGG-[W]WW`: with `YYYY` two weeks around New Year can get the same name.

`nixe weekly` and `nixe monthly` open the same files from the [command line](./command-line).

Set them in the [vault configuration](./vault-config), in the file `.nixe/config.json`, under `weekly` and `monthly`:

```json
{
  "weekly": { "folder": "Journal/Weeks", "format": "gggg-[W]ww", "template": "Templates/Week" },
  "monthly": { "folder": "Journal/Months", "format": "YYYY-MM", "template": "Templates/Month" }
}
```

| Key | Without it |
|---|---|
| `folder` | The folder of the journal role, else the top of the vault |
| `format` | `gggg-[W]ww` for a week (`2026-W10`), `YYYY-MM` for a month (`2026-03`) |
| `template` | The new note is empty |

The settings of the app have no weekly or monthly values. The format takes the letters of [the daily notes](#where-the-daily-notes-go), and a change counts the next time you run a command.

**The first day of the week** follows the `language` of the vault configuration: Monday for German, else Sunday. With a letter of the ISO week in the format (`GGGG`, `GG`, `WW`, `W`, `Wo`) it is Monday in every language.

The name of a note comes from the first day of its week or month. In its template, `{{title}}` is the name of the note, `{{date}}` that first day and `{{time}}` the time now.

## Templates

A template is a normal note in your template folder. Insert one into the note you are writing:

1. Put the cursor where the text should go.
2. Run **Insert template**, press its button in the formatting toolbox, or type `/` in the quick switcher.
3. Choose the template.

The template folder is **Template folder** in the vault configuration, else **Settings → Vault → Files and links → Template folder**.

These placeholders are filled in:

| Placeholder | Becomes |
|---|---|
| `{{title}}` | The name of the note |
| `{{date}}` | Today, as `2026-12-09` |
| `{{time}}` | The time, as `14:30` |
| `{{date:dddd, D MMMM}}` | Today in your own format, here `Wednesday, 9 December` |
| `{{time:HH:mm:ss}}` | The time in your own format |

A template for meetings, saved as `Templates/Meeting.md`:

```markdown
---
tags: [meeting]
---

# {{title}}

{{date:dddd, D MMMM YYYY}}, {{time}}

## Who

## Notes

## Next steps

- [ ] 
```

If the template has properties, they are added to the properties of your note. Values your note already has stay.

The daily note template is used for the whole new note, properties included.

## Capture a thought from anywhere

A shortcut opens a small window on top of every other program, even when Nixe has no window open. Type, press `Enter`, and the text is in your vault.

### Turn it on

1. Open **Settings → Vault → Capture**.
2. Enter a **Global shortcut**, for example `CommandOrControl+Shift+Space`.
3. Choose where it goes under **Save captures to**:
   - **Today's daily note**: the text is added at the end of today's note.
   - **A new note in the inbox folder**: each capture is its own note, named like `2026-12-09 143000.md`.

With a shortcut set, Nixe stays in the tray when you close its window, so the shortcut keeps working. The tray menu has **New capture**, **Open Nixe** and **Quit**. Leave the shortcut empty to turn capture off.

### In the window

| Key | Does |
|---|---|
| `Enter` | Saves |
| `Shift+Enter` | A new line |
| `Escape` | Throws the text away |
| `[[` | Links a note; choose with the arrow keys and `Enter` or `Tab` |
| `Ctrl/Cmd+Shift+V` | Pastes. A web address becomes a link with the title of the page |
| `Alt+Enter` | When the text is only a web address: saves it as a [link note](./web-links) |

### The inbox

**Inbox folder** says where new captures go. Empty means the folder of new notes of the vault, else `Inbox`.

**Inbox note template** gives each new capture a frame. `{{content}}` marks where the text goes:

```markdown
---
tags: [inbox]
---

{{content}}

Captured {{date}} at {{time}}
```

## Where new notes go

`Ctrl/Cmd+N` or **New note** creates a note named `Untitled.md`. It goes to the **Folder of new notes** of the vault configuration, else to the folder of the inbox role, else to the top of the vault. A note you create from a link or the quick switcher follows the same rule.

## Good to know

- Captures are synced with [Git](./git-sync) the next time Nixe syncs.
- Names of days and months are English, so `dddd` is always *Monday*, not the day in your language. Only `LL` writes the German month in a German vault.
- Your [tasks](./tasks) in the template folder do not show in the Tasks view.

## When something goes wrong

| What you see | What to do |
|---|---|
| **Daily note template not found** | The template of daily notes does not exist. Fix its path in the vault configuration |
| **Weekly note template not found** / **Monthly note template not found** | The template named in the message does not exist. Fix `template` under `weekly` or `monthly` |
| **No previous daily note.** / **No next daily note.** | There is none in that direction, or the format has no year, month and day |
| **No previous weekly note.** / **No next weekly note.**, and the same for monthly | There is none in that direction |
| **This command needs a daily note.** / **This command needs a daily or weekly note.** | Open such a note first. If one is open, its name does not fit the format, or the format has no year, month and day (for a week: no year and week) |
| **Insert template** lists nothing | No template folder is set, or it has no notes |
| The capture shortcut does nothing | A message said the shortcut is not valid, or another program uses it. Try another one |
