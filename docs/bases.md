# Bases

A `.base` file shows the files of the vault, notes and attachments, as a table, as [cards](#cards), as a [list](#list) or as a [board](#kanban). The format is the one of
[Obsidian Bases](https://obsidian.md/help/bases/syntax); Nixe supports a first part of it. The tab of
a base [edits its YAML](#editing-the-yaml), where a base is [extended](#extending-a-base), and the table [edits](#editing-cells) the properties of
the notes. A note can [show a base](#bases-in-notes) of its own or [embed](#embedding-a-base-file) a
`.base` file.

## Opening a base

The file tree lists `.base` files, also in folders that contain nothing else that is listed. A click
(in the tree, in the [Bases view](#the-bases-view) or on a bookmark) opens the base in a tab of its own; a second click focuses that tab. The tab is not restored with the
layout. [Vault health](cli.md) does not count a base as an unused attachment. A base that shows only its
file name says how to extend it, see [Extending a base](#extending-a-base).

## The Bases view

The button **Bases** of the activity bar (and the command *Show bases*) opens a sidebar view that
lists every `.base` file of the vault by name, with its folder next to it, sorted by name. The list
follows the vault: a base created, renamed or deleted elsewhere shows up or goes away. A click opens
the base in its tab; the row of the base in the active tab is marked. The button **+** in the header
does what the command *New base* does (see [Creating a base](#creating-a-base)); a vault without bases
shows a hint with that button. Reordering is left to the file tree.

A row shows two buttons on hover and keyboard focus (always on a touch screen): **✎** (*Edit base*,
the YAML) and **…**, which opens the menu of the row; the menu also opens by right click and the menu
key. Its entries (#1022):

- **Edit base**, **Rename** (also **F2**, see [Renaming a base](#renaming-a-base)).
- **Duplicate** copies the file to `<Name> copy.base` beside it (numbered if taken) and opens the
  copy in the inline rename.
- **Reveal in file tree** switches the sidebar to the file tree and expands the folders of the base.
- **Delete** (also the **Delete** key on the row) moves the base to the trash of the vault, as the
  file tree does, and the toast offers Undo. Notes that embed the base are listed first and a
  refusal keeps it.

## Renaming a base

A base is renamed where it is shown, with the rename path of the file tree (`VaultOpsService.rename`):
links and embeds (`![[Name.base]]`, `![[Name.base#View]]`) are rewritten after the same confirmation
that lists the notes, a Git vault gets one commit that Undo takes back, and the open base tab follows
the new name (the typed YAML of the tab is written before the file moves).

- **In the base tab** a double click on the name in the header, or **F2**, edits the name inline
  (without `.base`). **Enter** renames, **Escape** cancels.
- **In the Bases view** the row has *Rename* in its context menu and on **F2**, with the same inline
  edit.
- A taken or invalid name (empty, or with `/ \ : * ? " < > |`) is refused inline with the reason; the
  field stays open and nothing is renamed. The name is edited without `.base`, which is added.

Moving a base to another folder stays with the file tree.

## Creating a base

The command *New base* (command palette) creates `Untitled.base` in the folder new notes go to; the
entry **New base** of the context menu of a folder in the file tree (or of its empty area, for the
vault root) creates it in that folder. A taken name gets a number (`Untitled 1.base`); nothing is
overwritten. The new base holds one table view that shows the file name, as Obsidian's *Create new
base*, and opens in its tab, with its name in the inline rename field, selected (#1014): typing and Enter
renames it by the [rules of the rename](#renaming-a-base), Escape or leaving the field keeps
`Untitled`, and a taken or invalid name is refused in the field with the reason. In the tab the
button **Edit base** [edits the YAML](#editing-the-yaml).

The entry **New base of this folder** of the context menu of a folder inside the vault creates
`<Folder>.base` there (numbered if taken) with `filters: file.inFolder("<path>")` and a table view
that orders `file.name` and the five most used properties of the notes in the folder (the command
`properties` with the folder). A folder without notes gets `file.name` only (#1020).

## Creating a note from a base

The button **New note** in the header of a base tab, also the command **New note in this base** of the palette (not while the YAML is edited; not in an embed or a
`base` block) creates a note (#1019). Its folder is the one of a `file.inFolder("…")` condition, else the
new-note folder. Its frontmatter holds what the equality conditions (`status == "reading"`, also
`note.status`; strings, numbers, booleans) and `file.hasTag("book")` (as `tags`) of the base and of the
shown view ask for, when they are joined by `and`. A condition that cannot be turned into a value (`or`,
`not`, `<`, `!=`, functions, a second value for one property) is left out. The new note shows as a row
with its name in the inline rename (**Enter** renames it, **Escape** keeps `Untitled`; a refused name
stays in the field with its reason); the other cells are edited as usual. When a condition was left out,
a message says that the note may not show in the base and offers **Open it**. Templates per base,
cards and embeds are not covered.

## Editing the YAML

The button **Edit base** in the header of the tab (and the command *Toggle YAML of the base*)
switches between the view and the YAML of the file in a plain editor; a second press shows the view
again, which then reads the YAML as it was typed. The button keeps its name in both states; it is
shown as pressed while the YAML is open. The editor can also be reached from elsewhere, each opening
the base in its tab already in the YAML mode (the mode is not stored: the tab is not restored in it):
the command *Edit base* of the palette (only in a base tab), the action **Edit base** of an embedded
`.base` file in a note (reading view and live preview) and the hover action **Edit base** of a row of
the [Bases view](#the-bases-view); the click on the row still opens the view.

While typing, the editor completes and checks the YAML (`features/bases/base-completion.ts`):

- Completion (after a character, or Ctrl+Space) offers the keys of a base and of a view (`filters`,
  `formulas`, `properties`, `views`, `type`, `name`, `order`, `sort`, `groupBy`, …), the values of `type`, `markers` and the like, the property
  names of the vault and the `file.` fields in `order` and in expressions, the
  [summary names](#summaries) (those of the base and the built-in ones) for a property below `summaries` of a view,
  `values` in a [summary of the base](#summaries-of-your-own), and the functions with their signature
  (`file.hasTag("a", "b")`, `if(condition, then, [else])`, and after a dot the functions of a value). Inside `filter`, `map` and `reduce`
  it offers [`value`, `index` and `acc`](#expressions-for-each-item). In an
  expression a name with spaces is inserted as `note["name"]`. Nothing is offered inside a comment or for the name of a formula.
- A moment after typing stops, invalid YAML and an unknown function in `filters`, `formulas` or `summaries` of the base are underlined as errors at
  their place, with the message on hover. The first problem, an error before a warning, is also written with its line
  below the editor.
- Parts that are read but not applied ([Not supported yet](#not-supported-yet)) are underlined as a warning:
  a column of an unknown `file.` field. Other [errors](#errors) of the view, such as a syntax error inside
  an expression, show only in the view.
- The check does not change the text: what is typed is saved as typed.

Saving works as for a note:

- The text is written a second after typing stops, on Mod+S, when the editor loses the focus, when
  the view is shown again, when the tab closes and when the window closes. The tab title marks
  unsaved edits.
- A write replaces the file only while it still holds the text that was read or written last
  (`replace_text_file`), so a change made elsewhere is never overwritten. The tab then says that the
  base changed on disk: *Reload* takes the version on disk and drops the edits, *Keep mine* writes the
  edits over it. While nothing is typed, a change on disk is taken over into the editor. A tab that
  closes or is left during such a conflict, also one that a write still under way runs into, writes
  the edits to a copy next to the file (`Books (unsaved copy …).base`), and the app says where. Back
  in the tab, the editor holds the version on disk without a conflict, the message with the path of
  the copy stays, and new edits are saved again.
- Invalid YAML is saved as typed; the view shows its [error](#errors).
- A failed write is shown in the tab and written to the log; the text stays in the editor and is
  written by the next save. A write that fails as the tab closes is shown by the app, which stays.
- The typed text belongs to the tab: switching between the YAML and the view, or to another tab,
  loses nothing.

Only a `.base` file inside the open vault is written; a file that is not valid UTF-8 is not opened in
the editor. A base in a note has no YAML editor of its own: an embed offers *Edit base*, which opens its file in
its tab; a `base` block has no file and is edited in the note.

## Extending a base

A new base shows only the column `file.name`: its view has no `order`. The tab then shows a hint
below the header that names the **+** of the table header, **Filter** and the button **Edit base**
that [opens the YAML](#editing-the-yaml). The **+** [adds a column](#adding-a-column), **Filter**
[adds folder, tag and property conditions](#adding-a-filter) and the header [sorts](#adding-a-sort); other
filters and views are set in the YAML, and the tab shows the result once the file is saved.
The hint is not shown in a [`base` block](#bases-in-notes), an embed, or while the YAML is edited.

### Adding a column

The table header of a base tab ends with a **+** (in its last header). It opens a list with a filter
field: the properties of the notes of the vault, most used first, the [`file.` fields](#file-fields)
and the [formulas](#formulas) of the base (`formula.<name>`), without the columns the view shows
already. A click on an entry, or the arrow keys and Enter (ArrowDown moves from the filter field into
the list), appends it to the `order` of the shown view. A view without `order` gets
`[file.name, <chosen>]`, a base without `views` a table view with that `order`. A property whose name
starts with `file.`, `formula.` or `note.` is written as `note.<name>`. The **+** is not offered in a
cards or list view, a `base` block or an embed.

The change is written into the text of the file: only the lines of `order` change (a new line in a
list written `- a`, a new entry in `[a, b]`); comments, the order and quoting of the keys, unknown
keys and the style of the lists stay. Every new text is parsed again and must hold the old base with
exactly that column more (`src/app/features/bases/base-edit.ts`). Nothing is written, and a message
with **Edit base** says why, when

- the YAML is not valid,
- the file has a form the writer does not change: a flow list with comments inside, `views` or
  `order` that is no list, a view written as `{ … }`, an anchor or alias on the edited list,
- the file changed on disk since the view read it (`replace_text_file` writes only while the file
  holds what was read): the view then shows the version on disk and the column is added again from
  there.

While the [YAML editor](#editing-the-yaml) of the tab holds the text of the file, the column is
added to that text, unsaved edits included, and saved with it, with the conflict handling of the
editor.

In the YAML the columns are the entries of the view's `order`, shown from left to right. A property is
written by its name, a [`file.` field](#file-fields) with its prefix:

```yaml
views:
  - type: table
    order: [file.name, rating, status]
```

### Hiding and moving columns

The menu of a column header (the **⋮** button, a right click or the menu key on the header) has
**Hide column**, **Move left** and **Move right**; each changes the `order` of the shown view through
the writer above: the entry is taken out or moved, every other entry keeps its text (quoting), and
the lines around `order` stay. A header can also be dragged to another header with the pointer
(pointer events, as the drag of a link, because HTML5 drag and drop does not work on Windows while the
window takes dropped files); the release moves the column there, Escape ends the drag. The menu is
the way with the keyboard only. The last column cannot be hidden (the entry is disabled, the writer
refuses it); a hidden column is added again with the **+**. A view without `order` shows only
`file.name`, so there is nothing to hide or move until a column is added. A list with a comment
inside is refused as a whole, with the message and **Edit base** of the other writes. None of this is
offered in a cards or list view, a `base` block or an embed.

### Adding a filter

The header of a base tab has **Filter** with the number of conditions of the shown view (also the
command *Toggle filters of the base* of the palette, not while the YAML is edited). It opens a
bar below the header with one row per condition and **Add condition**:

- **Folder** *is* / *is not* a folder of the vault (`list_folders`), written
  `file.inFolder("…")` or `!file.inFolder("…")`;
- **Tag** *has* / *has not* a tag of the vault (`tags`), written `file.hasTag("…")` or
  `!file.hasTag("…")`;
- **Property**: a property of the notes or a `file.` field (the list of the [column
  picker](#adding-a-column): the command `properties`, then `file.name` … `file.backlinks`;
  `file.properties` is left out), an operator by its type and a value:

  | Type | Operators | Value field |
  | --- | --- | --- |
  | Text (also a property of mixed types) | *is*, *is not*, *contains*, *is empty*, *is not empty* | Text with the values of the property |
  | List (`tags`, `file.tags`, `file.links`, …) | *contains*, *is*, *is not*, *is empty*, *is not empty* | Text with the values of the property |
  | Number (`file.size`) | *is*, *is not*, <, ≤, >, ≥, *is empty*, *is not empty* | Number |
  | Date (`file.ctime`, `file.mtime`) | *is*, *is not*, <, ≤, >, ≥, *is empty*, *is not empty* | Date picker (a day) |
  | Checkbox | *is checked*, *is not checked* (no *is empty*: `isEmpty()` is an error on a `true` or `false`) | None |

  The text field lists the values of the property from the index (`propertyValues`, most used
  first; the tags of the vault for `file.tags`, its folders for `file.folder`), filtered by what is
  typed. The rows are written as:

  | Row | Expression |
  | --- | --- |
  | `status` *is* / *is not* `reading` | `status == "reading"`, `status != "reading"` |
  | `tags` *contains* `book` | `tags.contains("book")` |
  | `author` *is empty* / *is not empty* | `author.isEmpty()`, `!author.isEmpty()` |
  | `rating` ≥ `4` | `rating >= 4` (also `<`, `<=`, `>`, `==`, `!=`) |
  | `due` < 10 June 2026 | `due < date("2026-06-10")` |
  | `done` *is checked* / *is not checked* | `done == true`, `done != true` (a note without `done` is not checked) |
  | `my status` *is* `a` | `note["my status"] == "a"`: a name that is no plain word (or is `file`, `note`, `formula`, `this`, `true`, `false`) is written in brackets |

The rows are joined with **and** and written as the `filters` of the shown view, through the writer of
[Adding a column](#adding-a-column) (`src/app/features/bases/base-filter.ts` turns the rows into
expressions and back): one row as an expression, several as an `and` group, and removing the last
row removes the key. A `"` or `\` of a folder or tag is escaped with `\` in the expression, and the
expression is quoted for YAML:

```yaml
views:
  - type: table
    filters:
      and:
        - 'file.inFolder("Books")'
        - '!file.hasTag("done")'
```

A new row is written once its folder or tag is chosen; a row whose kind changes from Folder to Tag
(or back) leaves the file until its new value is chosen. A Property row is written once its property
and, for an operator that takes one, its value are chosen: a typed text or number when the field is
left or with Enter, a value of the list and a day of the date picker at once. Another property keeps
the operator when its type has it and asks for the value again; *is empty* and the checkbox
operators drop the value. The bar is used with the keyboard: Tab moves
through the selects, ArrowDown opens one, and its filter field, the arrows and Enter choose. The
filters of the whole base are shown read-only above the rows; they are changed in the YAML.

The bar reads a `filters` of the view that is one such condition or an `and` of them; it also reads
`note.status` and `note["status"]` as `status`, single quotes, spaces, `date( "…" )` and a text that
names a date (`due > "2026-06-10"`, read as a text value), and writes them in the form above. Any other
`filters` (an `or`, a `not`, a group in a group, another function such as `status.lower() == "a"`, a
comparison of two properties, `x == false`, a date with a time, a number with an exponent) is shown as its text
with **Edit base**, without rows and without **Add condition**: the bar never rewrites it, and the
writer refuses to replace a `filters` it cannot read back. **Filter** is not offered in a
[`base` block](#bases-in-notes), an embed, or while the YAML is edited. A write that is refused or
fails shows a message with **Edit base**, as for a column.

In the YAML a `filters` of the view keeps only the rows that match it; a `filters` at the top of the
file applies to every view. Both have to match (see [Filters](#filters)):

```yaml
filters: file.inFolder("Books")
views:
  - type: table
    order: [file.name, rating, status]
    filters: status == "reading"
```

### Adding a sort

`sort` lists the properties the rows are sorted by, the first entry counts most, each with a
`direction` of `ASC` or `DESC` (see [Sorting](#sorting)):

```yaml
views:
  - type: table
    order: [file.name, rating, status]
    sort:
      - property: rating
        direction: DESC
      - property: file.name
        direction: ASC
```

### Adding a view

Each entry of `views` is a view with its own `order`, `filters` and `sort`. The
[view switcher](#views) of the tab lists them by `name`:

```yaml
views:
  - type: table
    name: All
    order: [file.name, rating, status]
  - type: table
    name: Reading
    order: [file.name, rating]
    filters: status == "reading"
  - type: cards
    name: Cards
```

In the tab of a `.base` file the switcher is also the editor of the list (not in a base in a note):

- **+** at its end adds a table view named `View 2` (the next free number) with the `order` of the
  shown view, shows it and opens its name for rename. A base without `views` gets its implicit view
  first, so the new one is the second.
- The menu of a view (right click on it, the menu key or Shift+F10 on the switcher, or **…** after
  it, which belongs to the shown view) has **Rename**, **Duplicate** (a copy after the view, named
  `<name> 2`, in rename), **Show as table**, **Show as cards**, **Show as list** and **Show as kanban** (every type but the current one;
  only the value of `type` changes) and
  **Delete**. The last view cannot be deleted.
- Rename takes Enter or leaving the field, Escape cancels; an empty name and the name of another
  view are refused with the reason, the field stays open.

Every change goes through the writer of the file (`src/app/features/bases/base-edit.ts`): only the
lines of that view change, comments and unknown keys stay, and the result is read again and must be
the old base with exactly that change. A base written in a form the writer cannot change (`views`
as a flow list, an anchor) is refused with a message that points to **Edit base**.

**Embeds follow a renamed view.** `![[Name.base#View]]` and `[[Name.base#View]]` name the view. When a
view that notes name is renamed, the notes are listed in a confirmation as for a renamed base, and
after it the name is rewritten in them (the index gives the notes and lines; an alias stays; a link to
another base on the same line is not touched). Declining changes nothing. A note whose write fails
(it changed in between) is told in a notice, the others are written. A name that cannot follow `#` in
a link (`[`, `]`, `|`, `#`, or a leading `^`) is refused for a view that is named. Deleting a view that
notes name lists them first and asks; the embeds then show *View not found*.

## Bases in notes

A fenced `base` block holds the text of a `.base` file; the reading view and the
[live preview](#in-the-live-preview) show the base in its place:

````markdown
```base
filters: file.hasLink(this.file)
views:
  - type: table
    name: Mentions
    order: [file.name, file.mtime]
  - type: cards
    name: Cards
```
````

- Views, filters, formulas, sorting, grouping and the [view switcher](#views) work as in the tab of a
  base file. The chosen view and a clicked sort stay while the note is shown; editing the block or
  opening another note drops them.
- [`this`](#this) is the note that holds the block. A block in an embedded note (`![[Note]]`)
  belongs to that note.
- The block follows changes in the vault. `this` reads the saved note from the index, so unsaved
  changes of its properties and links count after a save.
- In the reading view the values are read-only: [cells are edited](#editing-cells) in the live
  preview and in the tab of a `.base` file.
- Invalid content shows its [error](#errors) in place of the block; the rest of the note is shown.
- A block of a note outside the open vault, or of an unsaved new note, says that it is not supported.
- [Export, print](export.md), the published [site](export.md) and the link preview show a note that
  the base is shown in the reading view. The source mode of the editor and the rich diff show the
  block as code.

### Embedding a base file

`![[Books.base]]` shows the base of a `.base` file in the reading view and the
[live preview](#in-the-live-preview), `![[Books.base#Cards]]` starts with the view of that name:

```markdown
![[Books.base]]
![[library/Books.base#Reading list]]
```

- The file is resolved like a wikilink: a path from the vault root, else a name that is
  unique in the vault, without regard to case. The extension `.base` is needed.
- Without a view name the base starts like in its tab. The name is that of the view in the file; case
  does not matter when no view has it exactly. The switcher shows the other views.
- A file that is not found (also a name that two files have) shows `Base not found: …`, a view name
  that the file does not have `View not found: …`, both in place of the base.
- The embed follows changes of the `.base` file, also when it is created, renamed or deleted.
- Everything else is as for a `base` block: [`this`](#this) is the note that holds the embed, the
  values are read-only in the reading view, and [export, print](export.md) and the link preview show
  a note that the base is shown in the reading view. The rich diff and the published
  [site](export.md) show the embed as a link to the file, the source mode of the editor as text.

### In the live preview

The [live preview](frontend/editor.md#live-preview) draws a `base` block, and a line that is only the
embed of a `.base` file, as a widget with the base:

- The view switcher, sorting by a header, the links to notes and [cell editing](#editing-cells) work
  in the widget. A cell of the note you are editing changes the text of the editor (the frontmatter),
  together with your unsaved changes, and saves it.
- With the cursor or a selection in the block, its source shows. Move there with the keyboard, or
  click the widget outside its table, cards, list, board and view switcher (its header line, or the message of an
  error). The definition is changed in the source only.
- The chosen view and a clicked sort stay while the note is shown, also while the source shows or
  the widget is scrolled out of sight; editing the block or opening another note drops them. A widget
  that is drawn again shows its last table without a new query while the block and the vault are
  unchanged.
- A base inside a callout or an embedded note (`![[Note]]`), and an embed that shares its line with
  other text, are not drawn in the live preview.

## What is shown

The tab shows one view at a time, at first the first view of type `table`, without one the first
view. A view has one row (or [card](#cards), [list item](#list) or card of a [board](#kanban)) per
file of the vault that matches the [filters](#filters), sorted by path unless the view
[sorts](#sorting) them. As in Obsidian, these are all files, not only the notes: attachments (images,
PDFs, …) and `.base` files are rows too, so a base without filters shows every file and
`file.ext == "base"` finds the bases. Hidden files (a name or a folder that starts with `.`), the
folders `.obsidian`, `.git` and `.trash` and files that a `.gitignore` excludes are never rows. A
file that is no note has its [`file.` fields](#file-fields) and nothing else: no note properties,
tags or links, and its cells are read-only. The columns are the entries of the view's `order`:

| Entry | Column |
| --- | --- |
| `file.name` | The name of the note without its extension, of any other file with it (`photo.png`); a click opens the file as the file tree does: a note as a preview, a book in the reader, a base in its tab, any other file in the app of the system |
| every other [`file.` field](#file-fields) | The value of the field; dates in local time as `YYYY-MM-DD hh:mm:ss`, lists separated by commas, `file.properties` as `key: value` items |
| `status`, `note.status`, `note["status"]` | The note property `status` (the name ignores case) |
| `formula.total`, `formula["total"]` | The value of the [formula](#formulas) `total`. A `true` or `false` shows as a checkbox, a [date](#dates-and-durations) as `YYYY-MM-DD`, with ` hh:mm:ss` when it has a time, a duration in words (`1 day 2 hours`), a [link](#links) can be clicked, [HTML](#html) shows as such, an [image](#images) is shown, as is an [icon](#icons), an error shows in the cell |

Without `order` the only column is `file.name`; the same column is shown when no entry of `order` is
supported. `properties.<id>.displayName` sets the header of a column. A checkbox property shows as a
checkbox, a list as its items separated by commas, a missing property as an empty cell.

```yaml
properties:
  status:
    displayName: State
views:
  - type: table
    order:
      - file.name
      - status
```

The table follows changes in the vault, those of the `.base` file included.

## Views

The switcher in the header lists all views of the base by `name`, in the order of the file (a view
without a name as `View 2`, by its place). `table`, [`cards`](#cards), [`list`](#list) and [`kanban`](#kanban) views can be shown; another
type shows a message and the switcher stays. The chosen view belongs to the tab and follows the view by its name
when the file changes; when it is gone, the first table view shows again, without the sort of a
clicked header.

```yaml
properties:
  status:
    displayName: State
views:
  - type: table
    name: Reading list
    groupBy:
      property: status
      direction: ASC
    groupOrder:
      - reading
      - wish
      - null
    sort:
      - property: rating
        direction: DESC
      - property: file.name
        direction: ASC
    limit: 20
    order: [file.name, rating]
```

| Key of the view | Meaning |
| --- | --- |
| `sort` | The saved sort: a list of `property` and `direction`; the first entry counts most |
| `groupBy` | `property` and `direction`: the rows are put into groups by the value of the property |
| `groupOrder` | The values of the groups that show, in this order. Rows of other groups are hidden; an empty list hides all. `null` stands for the rows without a value. A listed group without rows shows with `0`. Without `groupBy` it has no effect |
| `limit` | At most this many rows; a whole number of 1 or more |
| `summaries` | Of a table view: property and the name of a [summary](#summaries) shown below its column |

A `property` is written like an entry of `order` and needs no column. `direction` is `ASC` (also
when left out) or `DESC`.

The keys `sort`, `groupBy`, `groupOrder` and `limit` are those Obsidian writes into a `.base` file.
The [syntax page](https://obsidian.md/help/bases/syntax) describes `groupBy`, `groupOrder` and
`limit` but does not name the key of the saved sort; `sort` with `property` and `direction` was
checked against bases saved by Obsidian, for example
[this one](https://github.com/BipinJungRai/NOAT/blob/26d835804df64d47fdbd0b024946c59980d1ffce/00%20Meta/Bases/Literature.base).
Earlier versions of Obsidian named the property of a `sort` entry `column`
([example](https://github.com/kepano/kepano-obsidian/blob/main/Templates/Bases/Shows.base)); it is
read too. (`order` is not a sort: it lists the columns.)

The rows of hidden groups are dropped first, the others are sorted, `limit` keeps the first of them
and these are put into their groups. The limit therefore counts over all groups; a group of an
automatic order (without `groupOrder`) that gets no row does not show.

### Sorting

- Numbers, dates and durations by their size, `false` before `true`, texts alphabetically without
  regard to case, lists item by item. Values of different types are grouped as by
  [`sort()`](#functions) of a list.
- Texts (also links, and in `sort()`) sort a letter with a diacritic with its base letter, as German
  and English dictionaries do: `Ärger`, `Öl` and `Über` come before `Zebra`, `ß` sorts as `ss`.
  `<` and `>` in expressions compare texts by their characters.
- Rows without a value (also an empty text or list) come last in both directions.
- Rows that are equal stay sorted by path.
- Groups follow the `direction` of `groupBy` in the same order, the group `No value` last. An entry
  of `groupOrder` matches a value that is written the same (`3` and `"3"`); a list value needs a
  list entry.
- A formula that fails for a note in the `sort` or `groupBy` of the view is an [error](#errors).

A click on a column header sorts by that column: ascending, a second click descending, a third one
removes it from the sort. `limit` applies to the rows in this order. A formula that fails sorts like
a missing value here.

In the tab of a `.base` file the sort chosen in a header is written as `sort` of the shown view
(`property` and `direction`), through the same writer as [adding a column](#adding-a-column): only
the lines of the key change, the other keys of the view stay as they are. A click replaces the
entries; a click with Shift adds the column as a further entry (or changes its direction). The
**⋮** menu of a header has **Sort ascending**, **Sort descending** and **Remove sort**; the last
deletes the column's entry, and the `sort` key with its last entry. The sort survives closing and
opening the base. A base written in a form the writer cannot change safely, or with invalid YAML,
gets a message and stays as it is. In a [`base` block](#bases-in-notes) and an embed the sort stays
a choice of the moment: it is not written, and switching the view drops it.

## Summaries

`summaries` of a table view maps a property to the name of a summary: a built-in one or
[one of the base](#summaries-of-your-own). The table shows the
name and the value below the column of that property, in a footer. A property is written like an
entry of `order`, with or without `note.`; of two entries for one column the first counts. A
property without a column is ignored, and so is `summaries` in other view types.

```yaml
views:
  - type: table
    order: [file.name, price, finished]
    summaries:
      price: Sum
      finished: Latest
```

| Name | Value |
| --- | --- |
| `Average`, `Median` | The mean and the middle value of the numbers |
| `Min`, `Max`, `Sum` | The smallest and the largest number, and their sum |
| `Stddev` | The standard deviation of the numbers, as of a whole population |
| `Range` | The largest minus the smallest number; without a number the time between the earliest and the latest date, as a duration |
| `Earliest`, `Latest` | The first and the last date |
| `Checked`, `Unchecked` | How many checkboxes are `true` or `false` |
| `Empty`, `Filled` | How many rows have no value (as a sort sees it: none, an empty text or list) or one |
| `Unique` | How many different values there are, without the empty ones |

A summary is computed over the rows that are shown, after the filters, `groupOrder` and `limit`.
In a grouped table each group heading also shows the summaries of its rows; the footer stays over
all rows. The number, date and checkbox summaries leave values of another type out (a text that
looks like a number or a date is a text). Without a value that fits, the summary is empty; so is
every built-in summary without rows. When a formula fails in a row, the summary of its column shows that
error.

A name that is neither built in nor defined in the base is named as
[not supported](#not-supported-yet) (`summary <name> of <property>`), the other summaries show.
`summaries` of a view that does not map properties to names is an [error](#errors) of the view.

### Summaries of your own

`summaries` of the base maps names to [expressions](#expressions) over `values`, the list of the
values of the column. A view uses them by name like the built-in ones, and a name of the base wins
over the built-in one of the same name.

```yaml
summaries:
  customAverage: 'values.mean().round(3)'
  missing: 'values.filter(value.isType("null")).length'
views:
  - type: table
    order: [file.name, rating, finished]
    summaries:
      rating: customAverage
      finished: missing
```

- `values` holds one value per shown row, also the missing ones (`null`); in a group heading those
  of the rows of the group. Elsewhere `values` is a property of the note.
- A summary reads no note: a property, a `file.` field, `this` and `formula.` are errors that name
  them.
- The [list functions](#functions) work on `values`, among them `mean()`, `sum()`, `min()`,
  `max()`, `median()`, `stddev()`, `earliest()` and `latest()`.
- A syntax error or a failure shows as an error in the cells of that summary; the table shows. A
  definition that no column uses does no harm. `summaries` of the base that is not a mapping is an
  [error](#errors).
- `values` may hold 2 000 000 characters and items together, more than the
  [limit of a value](#functions) of one note; a larger column shows an error in the summary cell.
  A function that gives a list (`filter`, `map`, `sort`, `unique`, …) keeps the limit of a value,
  and the results of all summaries of the base in one table are limited to 10 000 000. The work of
  the list functions counts towards the [bound of the query](#expressions-for-each-item).

## Editing cells

In a table (in the tab of a `.base` file and in the [live preview](#in-the-live-preview)), a cell
of a note property is edited in place and written into the frontmatter of the note of its row. `file.` fields and formulas are read-only, and so are [cards](#cards), [lists](#list), the values on a [board](#kanban) (a card is [moved](#moving-a-card) there) and every cell of a file that is no note.

A click on a cell shows its input; a checkbox is switched at once. Enter or leaving the cell takes
the value, Escape drops it.

| Value | Input |
| --- | --- |
| Text and links | A text field with the value as written (`[[Note]]`); several lines in a text area |
| Number | A number field; an empty or invalid entry changes nothing |
| Checkbox | A checkbox, undetermined while the property is missing |
| Date | A date picker; a date with a time, and a day that does not exist, is a text field |
| List, `tags`, `aliases` | The items with a button to remove each, and a field that adds one with Enter or `,` |

The type is that of the value; `tags` and `aliases` are always lists. An empty cell takes the type
of the first value in its column, else it is a text. A mapping, and a list that holds one, is
read-only.

Only the lines of the edited property change: comments, the order and the other lines stay as they
are. The key that differs in case only is the one that is changed. A quoted text stays quoted, a
`[a, b]` list stays on one line, and a list of `- item` lines keeps its comment lines. A note
without frontmatter gets one. A change that cannot be written without damaging the frontmatter
(a list item that an alias points to, a `[a, b]` list with comments inside, a comment between a
key and its value) is refused.

- A note that is **open in an editor** takes the change in the editor, together with its unsaved
  changes, and is saved at once, only while the file still holds what the editor last saw: a
  change made on disk in between is not overwritten, the editor shows it (reload, or Reload/Keep
  mine) and the cell keeps its old value. The change is refused while the editor asks what to do
  with a change on disk.
- Any **other note** is read, changed and written atomically, only while the file still holds what
  was read. A change made in between is not overwritten.
- Edits of the same note are applied one after the other.

The cell shows the new value while it is written. When it cannot be written (a change on disk,
invalid frontmatter, a file that is not UTF-8, a failed write), the old value comes back, a message
says why and the log has it. Only when you type in the note while its save fails does the change
stay in the editor; the message says so.

Renaming or deleting properties is not supported. Notes are [created from a base](#creating-a-note-from-a-base).

## Cards

A view of `type: cards` shows one card per file: the cover image, the name of the file and below it
every other entry of `order` with its header and value, written as in a [table cell](#what-is-shown).
[Filters](#filters), `sort`, `groupBy`, `groupOrder` and `limit` apply as in a table; a group has its
heading above its cards. Cards have no headers to click, so only the saved sort applies.

A click on a card opens its file as a click on its name in a table does, a click on a link in a value opens its target. The cards fill the
width of the tab in columns; in a pane narrower than a card there is one column as wide as the pane.

```yaml
views:
  - type: cards
    name: Library
    image: note.cover
    imageFit: contain
    imageAspectRatio: 1.5
    cardSize: 180
    order: [file.name, author, rating]
```

| Key of the view | Meaning |
| --- | --- |
| `image` | The property the cover comes from (a note property, a formula or a `file.` field), written like an entry of `order`. Without it the cards have no cover |
| `imageFit` | `cover` (also when empty or left out): the image fills the cover and is cut where it does not fit; `contain`: the whole image shows |
| `imageAspectRatio` | The height of the cover as a multiple of its width: `1` (default) is a square, `1.5` is taller, `0.5` flatter. Kept between 0.1 and 10 |
| `cardSize` | The width of a card in pixels, at least; the cards of a row share the space that is left. Default 200, kept between 50 and 800 |

The [cards page](https://obsidian.md/help/bases/views/cards) names the four settings, the kinds of
image values, the two fits and the square default, but not the keys of the file. The keys and the
meaning of the ratio (height by width) were checked against bases saved by Obsidian, for example
[this one](https://github.com/sapegin/dotfiles/blob/08d5eb8f15fd80ffc5a959c392a3175327ee3ea5/obsidian/zz-bases/Recipes.base),
and a [comparison with Obsidian 1.15.0](https://github.com/quartz-community/dev-mode/tree/8c93bd4cb9643a3c61b460f6ab2e45bc76bcb8e8/e2e/repros/bases-cards-obsidian).
The default width and the ranges are Nixe's own.

### Cover images

The value of the `image` property names the cover; it is resolved like an image in the note:

| Value | Cover |
| --- | --- |
| `"[[photo.png]]"`, `"![[photo.png\|300]]"` | The file of the vault the [link](#links) names; the size is ignored |
| `img/photo.png`, `/art/photo.png` | The file at that path, seen from the folder of the note (with a leading `/` from the vault root); else resolved like a link. `%20` and the like are read, a `?…` or `#…` at the end is ignored |
| `https://…`, `http://…` | The web image. As in notes, the app's content policy loads `https:` only |
| `"#ff8800"` | The color |
| a [link](#links) from a formula | Its file or web address |
| an [image](#images) from a formula | Its file or web address |

Images are the files notes embed as images (`png`, `jpg`, `jpeg`, `gif`, `svg`, `webp`, `bmp`,
`avif`). A card with no value, a list, another kind of value or file, a file that is not in the
vault, a failing formula or an image that cannot be loaded shows a placeholder. Files outside the
vault and `data:` addresses are not loaded.

## Formulas

`formulas` of the base maps names to [expressions](#expressions). Each is evaluated per note and used
as `formula.<name>` (or `formula["my name"]`) in `order`, in filters and in other formulas. The order
of the definitions does not matter; the name is matched exactly. `properties.formula.<name>.displayName`
sets the header of its column.

```yaml
formulas:
  price_text: if(price, price.toFixed(2) + " €")
  per_page: if(pages, (price / pages).toFixed(3))
  cheap: price.isTruthy() && price < 10
views:
  - type: table
    filters: formula.cheap
    order: [file.name, formula.price_text, formula.per_page]
```

A formula cannot be evaluated when it has a syntax error or an unknown function, refers to an unknown
formula, is part of a cycle (formulas that refer back to each other, also in a branch of `if` that is
never taken) or refers to such a formula. Every cell of its column then shows the message, for example
``the formulas form a cycle: `a` → `b` → `a` ``; a filter that refers to it is an
[error](#errors). A formula that nothing uses does no harm.
Long messages are shortened.

The formula values of one note are limited to 1 000 000 characters and items together, those of all
formula cells of a table to 10 000 000; what goes beyond shows an error.

## Filters

`filters` of the base and `filters` of the shown view both have to match. Each is an expression, or
a mapping with one of these keys over a list of expressions and further such mappings:

| Key | Matches when |
| --- | --- |
| `and` | every entry matches |
| `or` | at least one entry matches |
| `not` | no entry matches |

Empty filters and a group without entries set no condition.

```yaml
filters:
  or:
    - file.hasTag("book")
    - and:
        - file.inFolder("reading")
        - not:
            - status == "done"
views:
  - type: table
    filters: rating >= 4 && !archived
```

An entry is a text. Quote an expression that YAML would read as something else: one that starts with
`!`, `[`, `{` or a quote, contains `: ` or ` #`, or is just `true` or `false` inside a group.

### Expressions

- Literals: text in `"…"` or `'…'` (`\` escapes the next character, `\n` and `\t` are a line break
  and a tab), numbers (`3`, `1.5`), `true`, `false`, lists (`[1, "a"]`).
- [Regular expressions](#regular-expressions): `/pattern/flags`, only as an argument of `replace` and
  `split` and before `.matches(…)`.
- Note properties: `status`, `note.status`, `note["my status"]`; the name ignores case. A name with
  spaces or `-` needs the bracket form. A property written as `YYYY-MM-DD`, optionally with a time,
  is a [date](#dates-and-durations).
- [Formulas](#formulas): `formula.total`, `formula["my total"]`.
- [Items and fields](#items-and-fields) of a value: `tags[0]`, `address.city`.
- [Functions](#functions), global ones (`max(a, b)`) and those of a value (`title.lower()`).
- Operators, tightest first: `!` and unary `-`; `*` `/` `%`; `+` `-`; `<` `<=` `>` `>=`;
  `==` `!=`; `&&`; `||`. Parentheses group.

### Items and fields

`[…]` with a number reads an item of a list by its position, counted from 0: `tags[0]`,
`file.name.split(" - ")[1]`. A position that is not there, a negative one or one that is no whole
number gives no value.

A mapping of the frontmatter, and `file.properties`, is an object. `.name` or `["name"]` reads its
field:

```yaml
formulas:
  city: address.city # also address["city"] and note.address.city
  status: file.properties.status
  ends: events.map(value.endTime) # events: [{endTime: "10:00"}]
```

- The exact name wins over one that differs in case only. A field that is not there gives no value,
  as do an item and a field of a missing value.
- On an object every name is a field, so a field `length` or `year` is that field, and one that is not
  there has no value. On texts, lists and dates `length`, `year` and the other fields keep their
  meaning.
- A field a value does not have (`status.size` on a text), and `[…]` with a number on a value that is
  no list, is an [error](#errors). A misspelled field is found when a note is evaluated, so in a filter
  the message names the note.
- A date inside a mapping or in `file.properties` is a text; `date()` reads it.

### This

`this` is the file the base is shown in: the base file in its own tab, the embedding note for a
[block in a note](#bases-in-notes).

| Expression | Value |
| --- | --- |
| `this`, `this.file` | A [link](#links) to the file |
| `this.file.name`, `this.file.folder`, … | A [file field](#file-fields) of it |
| `this.file.hasTag(…)`, `this.file.hasLink(…)`, … | A [file function](#file-functions) of it |
| `this.status`, `this.note.status`, `this["status"]` | Its property `status`; a base file has none |

```yaml
filters:
  or:
    - file.hasLink(this.file)
    - author == this
    - editors.contains(this)
    - file.folder == this.file.folder
```

A property that is a wikilink (`"[[Ann]]"`) [counts as that file](#links) when compared with `this`.
`this` can be used in filters and formulas, not
as an entry of `order`, `sort` or `groupBy`; put it into a [formula](#formulas) for that.

### File fields

| Field | Value |
| --- | --- |
| `file.name` | The file name with its extension (`Dune.md`); the column of the same name leaves it out |
| `file.basename` | The file name without its extension |
| `file.path` | The path from the vault root |
| `file.folder` | The path of the folder; empty for a note in the root |
| `file.ext` | The extension without the dot (`md`) |
| `file.size` | The size in bytes |
| `file.ctime`, `file.mtime` | When the file was created and last changed. Where the file system records no creation time, `ctime` is the change time; a save that replaces the file can renew it |
| `file.tags` | The tags of the text and the frontmatter, without `#`; none for a file that is no note |
| `file.links` | [Links](#links) to the targets of the wikilinks and Markdown links: shown as the path of the file, else as the target as written |
| `file.embeds` | The same for embeds (`![[…]]`) |
| `file.backlinks` | [Links](#links) to the other notes that link to or embed this file, also for a file that is no note; shown as their paths |
| `file.properties` | The frontmatter properties; none for a file that is no note |

Links inside frontmatter values are not indexed and count in none of these.

### File functions

| Function | True when |
| --- | --- |
| `file.hasTag("a", "b")` | the note has one of the tags or a tag nested below one (`a/x`); case and a leading `#` do not matter |
| `file.inFolder("folder")` | the note is in the folder or below it |
| `file.hasLink("Note")` | the note links to or embeds that file; a name, a path or `[[…]]`, resolved like a link. A target that is no file matches links written the same way |
| `file.hasProperty("name")` | the frontmatter has the property; the name ignores case |

### Functions

They follow [Obsidian](https://obsidian.md/help/bases/functions) and JavaScript. Square brackets mark
an argument that can be left out. A number written before a dot needs no parentheses unless it is
negative (`(-5).abs()`).

| Global | Value |
| --- | --- |
| `if(condition, then, [else])` | `then` when the condition is true, else `else` (no value when left out). Only the chosen one is evaluated |
| `list(x)` | `x` when it is a list, else a list of `x`; empty for no value |
| `number(x)` | `x` as a number: a text is read (an error when it holds no number), `true` is 1, `false` 0, a date its milliseconds since 1970, a duration its length in milliseconds |
| `date(x)` | The [date](#dates-and-durations) a text names (`YYYY-MM-DD`, optionally `hh:mm[:ss]` and a zone); a date stays as it is. Any other text is an error |
| `duration(x)` | The [duration](#dates-and-durations) a text names (`"1 week"`); a duration stays as it is. Any other text is an error |
| `now()`, `today()` | The current date and time; the current day without a time. All rows of a table see the same moment |
| `random()` | A number from 0 up to, but not including, 1 ([random numbers](#random-numbers)) |
| `min(a, b, …)`, `max(a, b, …)` | The smallest or largest of the numbers |
| `link(path, [text])` | A [link](#links) |
| `html(text)` | The text shown as [HTML](#html) |
| `escapeHTML(text)` | The text with `&`, `<`, `>`, `"` and `'` as entities, to be put into [HTML](#html) |
| `image(x)` | The [image](#images) a path, a link or a web address names |
| `icon(name)` | The Lucide [icon](#icons) of that name |

#### Random numbers

Each call of `random()` gives another number for every note, every formula and filter, every place in an
expression and, inside `filter`, `map` and `reduce`, every item. While the view is loaded the number stays
the same, so a sort and the cell of its column agree. The numbers change with every reload of the view,
also the one after a change in the vault. So a `sort` by a formula with `random()` and a `limit` show a new
selection each time:

```yaml
formulas:
  shuffle: random()
views:
  - type: table
    sort:
      - property: formula.shuffle
    limit: 5
```

The numbers are not meant for security.

| Any value | Value |
| --- | --- |
| `x.isTruthy()` | Whether `x` counts as true ([values](#values)) |
| `x.isType(type)` | Whether `x` has the type `"null"`, `"boolean"`, `"number"`, `"string"`, `"date"`, `"duration"`, `"list"`, `"object"`, `"link"`, `"html"`, `"image"` or `"icon"` |
| `x.toString()` | `x` as text: lists joined by commas, dates in local time, durations in words, a link as `[[target]]`, [HTML](#html) as its source, an [image](#images) as its path or address, an [icon](#icons) as its name, empty for no value |

| Text | Value |
| --- | --- |
| `s.length` | The number of characters |
| `s.contains(a)` | Whether `s` holds the text `a`; case counts, here and below |
| `s.containsAll(a, b, …)`, `s.containsAny(a, b, …)` | Whether it holds all of them, or at least one |
| `s.startsWith(a)`, `s.endsWith(a)` | Whether it starts or ends with `a` |
| `s.isEmpty()` | Whether there is no text: empty or no value |
| `s.lower()`, `s.title()` | In lower case; every word with a capital first letter and the rest lower |
| `s.trim()`, `s.reverse()` | Without white space at both ends; backwards |
| `/a/.matches(s)` | Whether the [regular expression](#regular-expressions) matches somewhere in `s` |
| `s.replace(a, b)` | Every `a` replaced by `b`; `a` can be a [regular expression](#regular-expressions) |
| `s.slice(start, [end])` | The characters from `start` (counted from 0) up to before `end`; a negative position counts from the end |
| `s.split(separator, [n])` | The parts between the separator, at most the first `n`; an empty separator splits into characters. The separator can be a [regular expression](#regular-expressions) |
| `s.repeat(n)` | `s`, `n` times |

| Number | Value |
| --- | --- |
| `n.abs()`, `n.ceil()`, `n.floor()` | Without sign; rounded up; rounded down |
| `n.round([digits])` | Rounded to a whole number or to `digits` decimal places; a half goes up |
| `n.toFixed(digits)` | A text with exactly `digits` decimal places |
| `n.isEmpty()` | Whether there is no number |

| Object | Value |
| --- | --- |
| `o.keys()` | The names of its fields |
| `o.values()` | The values of its fields, in the order of `keys()` |
| `o.isEmpty()` | Whether it has no field |

| Date | Value |
| --- | --- |
| `d.year`, `d.month`, `d.day` | The year, the month (1–12) and the day of the month, in local time |
| `d.hour`, `d.minute`, `d.second`, `d.millisecond` | The parts of the time (0–23, 0–59, 0–59, 0–999) |
| `d.date()` | The day without the time |
| `d.time()` | The time as `hh:mm:ss` |
| `d.format(format)` | The date written with [Moment.js tokens](https://momentjs.com/docs/#/displaying/format/) in English (`"DD.MM.YYYY"`), except the locale tokens `gggg gg ww w wo e L LL LT`, which follow the `language` of the vault (German or English); text in `[brackets]` stays; a format has at most 1000 bytes |
| `d.relative()` | The distance from now in words (`3 days ago`, `in a month`) |
| `d.isEmpty()` | `false` |

| List | Value |
| --- | --- |
| `l.length` | The number of items |
| `l.contains(a)` | Whether an item equals `a` (as `==` does) |
| `l.containsAll(a, b, …)`, `l.containsAny(a, b, …)` | Whether it contains all of them, or at least one |
| `l.join(separator)` | The items as one text with the separator between them |
| `l.flat()` | The items of lists inside the list in their place, one level deep |
| `l.unique()` | Without repeated items; the first one stays |
| `l.sort()` | Smallest first. Items of different types are grouped: booleans, numbers, dates, durations, texts (also [HTML](#html), by its source, [images](#images), by their path or address, and [icons](#icons), by their name), links, lists and mappings, missing values |
| `l.reverse()` | Backwards |
| `l.mean()`, `l.sum()`, `l.min()`, `l.max()`, `l.median()`, `l.stddev()`, `l.earliest()`, `l.latest()` | The value of the [summary](#summaries) of the same meaning (`mean` is `Average`) over the items; no value without an item that fits |
| `l.slice(start, [end])` | The items from `start` (counted from 0) up to before `end`; a negative position counts from the end |
| `l.isEmpty()` | Whether it has no item |
| `l.filter(expression)` | The items for which the expression is true ([values](#values)) |
| `l.map(expression)` | The value of the expression for each item |
| `l.reduce(expression, start)` | One value: the expression runs for each item with `acc`, what it gave for the item before (`start` for the first one); `start` for an empty list |

A function of a list that gives a list gives a new one; the property or formula keeps its items.

#### Expressions for each item

The expression of `filter`, `map` and `reduce` is evaluated for each item of the list, with these names:

| Name | Value |
| --- | --- |
| `value` | The item |
| `index` | Its position, counted from 0 |
| `acc` | Only in `reduce`: the value so far |

```yaml
formulas:
  high: "marks.filter(value > 2)"
  next: "marks.map(value + 1)"
  sum: "marks.reduce(acc + value, 0)"
  largest: 'marks.filter(value.isType("number")).reduce(if(acc == null || value > acc, value, acc), null)'
  long: "lists.map(value.filter(value > 1).length)"
```

- Properties of the note, `file.`, `this` and `formula.` work inside as elsewhere. A formula that is used
  there does not see the names.
- In a list function inside another one the names mean the inner list (an `acc` of the outer `reduce` is
  not visible in an inner `map`). The list the inner function is called on, and the `start` of an inner
  `reduce`, still see the outer names: the first `value` of `value.filter(value > 1)` is the outer item.
- Everywhere else `value`, `index` and `acc` are properties of the note, `acc` also in `filter` and `map`.
  Inside, `note.value` is the property.
- An error for one item is the error of the whole expression.
- The work inside the list functions of one query is limited to 50 000 000: each value that is evaluated
  there counts 1 plus its size (characters and items). What is looked through counts too: the properties
  of the note for a property, its links for `file.links` and `file.embeds`, the tags, links or properties
  for a file function, and the list or text once more for each further argument of `containsAll` and
  `containsAny`. Beyond the limit a cell, the filter or the sort shows the error `the list functions take
  too long`; all further list functions of the query then fail as well. A sort by a click on a column
  is evaluated after the filters and the saved sort, so it never makes these fail.
  [Regular expressions](#limits-of-regular-expressions) take from the same amount.

- On a missing value, or with a missing argument, a function has no value. Exceptions: `isTruthy` is
  false, `isEmpty` true, `isType("null")` true, `toString` empty, `list` empty, and `if` takes a
  missing condition as false. `now()` and `today()` take no argument and always have a value.
- A function on a value of a type it does not take (`rating.lower()` on a number, `lower` on a list,
  `contains` on a date) is an error, as is an argument of the wrong type and a result of more than 100 000
  characters and items together. Guard a property of mixed types with `isType`:
  `if(rating.isType("number"), rating.round())`.

#### Regular expressions

A regular expression is written as in JavaScript, `/pattern/flags`:

```yaml
filters: '/^\d{4}-\d{2}/.matches(file.name)'
formulas:
  dashes: 'title.replace(/[:;]/g, "-")'
  swapped: 'author.replace(/(\w+) (\w+)/, "$2, $1")'
  parts: "path.split(/[,;] */)"
```

It has three places: `/a/.matches(text)`, `text.replace(/a/, b)` and `text.split(/a/, [n])`. Anywhere
else, for example as a column or an argument of `contains`, it is an error. Quote the expression with
`'…'` in YAML: in `"…"` every `\` has to be doubled. A `/` starts a pattern where a value is expected;
after a value (`a / b`, `(a + b) / 2`) it divides. Inside the pattern `/` is written `\/` or `[/]`.

| Flag | Meaning |
| --- | --- |
| `g` | `replace` replaces every match, without it the first one; it changes nothing for the others |
| `i` | Upper and lower case are the same, compared as with the flag `u` |
| `m` | `^` and `$` also match at the start and end of a line |
| `s` | `.` also matches a line break |
| `u` | `\p{…}` works (`/\p{L}+/u`), and unknown escapes are errors |

- `\d`, `\w` and `\b` mean the ASCII characters: `ä` is no `\w`. Use `\p{L}` with `u` for every letter.
  A character beyond the ASCII ones always counts as one, also without `u`.
- In a replacement `$1` to `$99` are the groups, `$&` is the whole match and `$$` a `$`; `$1st` is the
  first group and `st`. Any other `$`, also one of a group that does not exist, stays as it is written
  (`$<name>` too).
- `split` puts what the groups of the separator matched between the parts, as in JavaScript.
- **Different from Obsidian**: look-ahead (`(?=…)`, `(?!…)`), look-behind (`(?<=…)`, `(?<!…)`) and
  references to a group inside the pattern (`\1`, `\k<name>`) are errors. They need an engine whose
  search can take exponential time; the one used here reads a text in linear time, so a pattern such as
  `/(a+)+$/` ends as well. Flags inside the pattern (`(?i:…)`) are not supported either.

##### Limits of regular expressions

- A pattern has at most 1000 bytes and compiles to at most 512 KiB (`a{100000}` is too large), the text
  at most 100 000 bytes. A base has at most 1000 patterns; large ones count up to 16 times.
- The searched text counts for the 50 000 000 units of work of a query, the same ones as for the
  [list functions](#expressions-for-each-item): each byte 1 with a pattern that compiles to at most
  4 KiB, and twice as much with every doubling of that size, up to 128. `\p{L}` alone compiles to
  more than 32 KiB, so each byte counts 16.
- Every further search in the same text (`g`, `split`) counts the whole rest of the text again,
  because it may have to read it again. Replacing each of 9000 characters is possible,
  each of 100 000 is not.
- Beyond the limit the error is `the regular expressions take too long`; all further patterns and list
  functions of the query then fail as well.

#### Dates and durations

A date is a day (`2026-06-10`) or a point in time of the years 0 to 9999; a zone is written `Z`,
`+01:00` or `+0100`, and without one the time is local. A text of more than 100 bytes names no date
and no duration. `link` and `file.hasLink` take a date as the name of a note (a daily note). Dates are the date
properties of the notes, `file.ctime`, `file.mtime` and what `date`, `now` and `today` give. A text
property that only looks like a date (`2026-02-30`) and the items of a list property stay texts.

A duration is a number and a unit, with or without a space:

| Unit | Written |
| --- | --- |
| Year, month | `y`, `year`, `years`; `M`, `month`, `months`; whole numbers only |
| Week, day | `w`, `week`, `weeks`; `d`, `day`, `days` |
| Hour, minute, second | `h`, `hour`, `hours`; `m`, `minute`, `minutes`; `s`, `second`, `seconds` |

| Expression | Value |
| --- | --- |
| `date + "1M"`, `date - "2h"` | The date moved by the duration, a text or `duration(…)`. Chains add one after the other: `date("2024-12-01") + "1M" + "4h"` |
| `date - date` | The duration between them; between two days without a time, whole days |
| `duration + duration`, `duration - duration` | Their sum or difference; the right side can be a text |
| `duration * n`, `duration / n` | `n` times as long, or a part of it; the duration stands on the left |
| `<` `<=` `>` `>=` `==` `!=` | Dates compare by their moment, also with a text that names a date; durations by their length, also with a text |

- Years and months follow the calendar: one month after January 31 is the last day of February. A
  day is 24 hours; added to a date without a time, whole days and weeks give a date without a time,
  also across a change of the clock. Hours, minutes and seconds give the date a time.
- Where durations are compared or turned into a number, a month counts 30 days and a year 365. The
  days between two dates as a number: `number(today() - due) / 86400000`.
- Anything else (`date + 1`, a text that is no duration, a result out of range) has no value.

```yaml
formulas:
  overdue: if(due < today(), today() - due)
  recent: file.mtime > now() - "1 week"
  next: (date(last) + "2w").format("DD.MM.YYYY")
```

#### Links

`link("Note")` takes a path, a name or `[[…]]`, resolved like a link in a note; `link("https://…")`
(also `http`, `mailto`, `tel`) is a web address. The second argument is the text shown. A click on the
cell opens the note in a tab or the address outside the app; a link to another kind of file or to no
file is plain text, as is a link inside a list. Two links are equal when they name the same file, or,
where there is no file, the same text ignoring case. `file.hasLink` takes a link too.

Compared with a link (`==`, `!=` and the `contains` functions of a list), a text that is a wikilink
(`"[[Ann]]"`), also inside a list, counts as the file it names; a property that is a single text is
searched like a list of one. So these match:

```yaml
file.links.contains(this.file)          # the notes that link to `this`
file.backlinks.contains(link("Ann"))    # the notes that Ann links to
related.contains(link("A"))             # related: ["[[A]]"]
```

A link of `file.links`, `file.embeds` or `file.backlinks` also equals the text of its path (of its
target where there is no file), and `toString` and `join` give that text.

#### HTML

`html(text)` shows its text as HTML in a cell, a card or a list item, for a badge or a styled text:

```yaml
formulas:
  badge: 'html("<span style=\"color: green\">" + escapeHTML(status) + "</span>")'
```

**A property in it needs `escapeHTML`.** Without it a `<` or `&` in the property is read as HTML, so
the cell shows something else than the note says.

- **What it may hold** is what the [HTML of a note](frontend/markdown-pipeline.md#what-a-notes-html-may-hold)
  may hold, cleaned by the same sanitizer: no script, event handler, `<style>`, form, button or input
  but a checkbox, no `javascript:` address, no `data-` attribute, and an inline `style` with no
  `position` but `static` and `relative`. Markdown in it is not read.
- **Size**: nothing shows outside the cell, card or item. What is wider than 40rem (in a card: than
  the card) or higher than 20rem scrolls inside.
- **In a card** a click on it beside a link opens the file of the card, but the summary of a
  `<details>` only folds. Its text cannot be selected, and an audio or a video has no working controls.
- **Images** load as in the note of the row: a path from its folder, a leading `/` from the vault
  root, else resolved like a link; a web image over `https:`; nothing from a server path
  (`\\server\share`).
- **Links**: a web, mail or phone address opens outside the app. A path or a name opens the file of the
  vault it means in the note of the row; a `#heading` behind it is not scrolled to. Any other link
  does nothing.
- **Type**: `isType("html")` is true. It equals only HTML with the same source, not a text, and the
  functions of a text and `+` do not take it: build the text first. `toString()`, `join`, sorting,
  grouping and the headings of groups use the source, as do an entry of a list,
  [`nixe base`](cli.md#bases) and [`base_rows`](mcp.md#rows-of-a-base).

#### Images

`image(x)` shows an image in a cell, a card or a list item. `x` is a path, a
[link](#links) or a web address, mostly from a property:

```yaml
formulas:
  photo: image(cover)
```

- **What names an image** is what names a [cover](#cover-images), seen from the note of the row, but
  a color: a file of the vault with an image extension, or an `http` or `https` address (the app's
  content policy loads `https:` only). A `data:` address, a path outside the vault, a color and any
  other file are not loaded.
- **Shown** at most 160 px high and as wide as its place, loaded when it comes into view, with the
  name of the file as its alternative text. An image that names nothing, or cannot be loaded, shows
  as text. A click on it does what a click beside it does.
- **No value** for a missing property. A value that is no text or link (a number, a list) is an
  error.
- **Type**: `isType("image")` is true. `toString()`, `join`, sorting, grouping, the headings of
  groups, an entry of a list, [`nixe base`](cli.md#bases) and [`base_rows`](mcp.md#rows-of-a-base)
  use the path in the vault or the address as text, and the argument as written when it names no
  image. Two images are equal when that text is; an image does not equal a text.
- A formula with `image()` can be the `image` of a [cards](#cards) or [kanban](#kanban) view.

#### Icons

`icon(name)` shows the [Lucide icon](https://lucide.dev/icons/) of that name in a cell, a card or a
list item:

```yaml
formulas:
  next: icon("arrow-right")
```

- **The name** is written as Lucide writes it (`arrow-right`), also with the prefix `lucide-`. A name
  without an icon shows as text.
- **Shown** as large as the text around it and in its color. The name is its accessible name and
  tooltip. A click on it does what a click beside it does.
- **Loaded** with the first icon that is shown; the icons are part of the app, nothing comes from the
  network.
- **No value** for a missing property. A value that is no text (a number, a list, a link) is an
  error.
- **Type**: `isType("icon")` is true. `toString()`, `join`, sorting, grouping, the headings of
  groups, an entry of a list, the text of a link (`link("Note", icon("plus"))`),
  [`nixe base`](cli.md#bases) and [`base_rows`](mcp.md#rows-of-a-base) use the name as written. Two
  icons are equal when their names are; an icon does not equal a text.

### Values

- A missing property has no value. It equals only another missing one, is in no order (`<`, `>`, …
  are false) and counts as false.
- `null` is no value.
- False are: no value, `false`, `0`, an empty text, list or mapping. Everything else is true.
- `==` needs the same type: `"5"` is not `5`, texts compare with case, lists item by item. A date
  or a duration also equals a text that names it.
- Order exists between numbers, between texts, between [dates and durations](#dates-and-durations)
  and between one of those and a text that names one (`file.mtime > "2026-01-01"`).
- `+` adds numbers and joins texts (also a text and a number, and a date or duration after a text);
  `-` `*` `/` `%` take numbers; dates and durations have the
  [operations above](#dates-and-durations). Anything else, a division by zero included, has no value.
  Joined texts have the size limit of the [functions](#functions).

## Not supported yet

These parts are read but not applied; the tab names the ones the file uses, so the table is never
silently sorted or cut wrongly:

- a [summary](#summaries) of a view by a name that is neither built in nor defined in the base
- columns of unknown `file.` fields, and a `sort`, `groupBy` or `image` by one

In filters and formulas, other functions, look-around in [regular expressions](#regular-expressions) and other fields of values
are not supported: they are [errors](#errors).

Other keys are ignored. Other view types, a form that changes the definition (only its
[YAML](#editing-the-yaml) is edited) are not supported. The command line reads bases with
[`nixe bases` and `nixe base`](cli.md#bases), an agent with the [MCP tools](mcp.md#tools) `bases`
and `base_rows`. [Editing](#editing-cells) of values is limited to the cells of a table.

## List

A view of `type: list` shows one list item per file. The first entry of `order` is the main text of
the item: `file.name` opens the file, a link opens its target, as in a table. When it has no value
for a file, the name of the file shows and opens the file. [Filters](#filters), `sort`, `groupBy`,
`groupOrder` and `limit` apply as in a table; a group has its heading with the number of its rows
above its items. A list has no headers to click, so only the saved sort applies. The values are
read-only, and a list looks the same in the tab, a `base` block, an embed, the reading view and the
live preview.

```yaml
views:
  - type: list
    name: Reading list
    markers: number
    indentProperties: true
    order: [file.name, author, rating]
```

| Key of the view | Meaning |
| --- | --- |
| `markers` | `bullet` (also when empty or left out), `number` (starting at 1 in each group) or `none` |
| `indentProperties` | `true`: each further entry of `order` with a value is an indented item with its header and value. `false` (default): the values follow the main text on the same line |
| `separator` | The text between the values on one line, `,` when left out. A blank is put after a separator that does not end with one. Not used with `indentProperties: true` |

A value that is missing leaves no empty place. Another value of one of the three keys is an error
that names the key; other view types ignore them. The
[help page](https://obsidian.md/help/bases/views/list) of Obsidian names the settings, not the keys;
these follow bases saved by Obsidian, for example
[this one](https://github.com/aarnphm/aarnphm.github.io/blob/main/content/ideas.base).

## Kanban

A view of `type: kanban` shows the files as cards in columns, one column per value of the property of
`groupBy`. The heading of a column has its value and the number of its cards. The columns are in the
order of `groupBy`, the column **No value** of the files without a value last. With `groupOrder` they
are those of its entries, in that order: an entry without a file is an empty column, a value that is
not listed is hidden, and `null` stands for **No value**. [Filters](#filters), `sort` and `limit` apply
as in a table, and the cards of a column keep the order of the sort.

The first entry of `order` is the title of a card and opens the file; without a value for a file, the
title is the name of the file. The other entries stand below it with header and value, and their links
work, as in the [cards view](#cards). The values are read-only; the value of a column changes when its
card is [moved](#moving-a-card).

```yaml
views:
  - type: kanban
    name: Projects
    groupBy:
      property: note.status
      direction: ASC
    groupOrder: [Planned, In progress, Done, null]
    columnWidth: 300
    image: note.cover
    order: [file.name, owner]
```

| Key of the view | Meaning |
| --- | --- |
| `columnWidth` | The width of a column in pixels. Default 260, kept between 150 and 800; in a pane narrower than that, a column is as wide as the pane |
| `image`, `imageFit`, `imageAspectRatio` | The cover of a card, by the rules of the [cards view](#cover-images) |

Another value of one of these keys is an error that names the key. The board scrolls sideways; in a
tab each column scrolls on its own, and in a note the board is at most 70 % of the window high. A view
without `groupBy` shows all cards in one column without a heading and says that the board needs a
property to group by; the tab offers **Group by** and **Edit base** there. The board is a region with the name of the
base, each column a region with its value as label and a list of cards.

### Moving a card

A card dragged onto another column gets the value of that column: it is written into the property of
`groupBy` in the frontmatter of the note, in the way of an [edited cell](#editing-cells), so only the
lines of that property change. Near the left or right edge the board scrolls. Dropping the card on its
own column or outside of the columns, or pressing Escape, writes nothing. A touch scrolls and drags
nothing.

The **…** button of a card has **Move to** with the names of the other columns; a right click, the menu
key and `Shift+F10` open it as well. It works by keyboard and by touch.

- The written value is that of the first note of the column, with its type and notation; for an empty
  column it is the entry of `groupOrder`. Numbers, checkboxes, dates with their time and lists stay what
  they are. **No value** leaves the key without a value (`status:`).
- The card shows in its new column at once. When the value cannot be written, the card goes back and a
  message names the note and the reason. Of two quick moves of a card the last one counts.
- The board may change while a card is dragged or its menu is open, for example after a sync. The card
  still gets the value of the column that was chosen; when that column is gone from the board, the
  card brings it back.
- A note that is open in an editor takes the change there with its unsaved text, and a note that changed
  on disk meanwhile is not overwritten, by the rules of [Editing cells](#editing-cells).
- The message *`<note>` moved to `<column>`* offers **Undo** for 8 seconds. Undo writes the old value
  back, or removes the key when the note had none. When the property was changed again in between, it
  changes nothing and says so. A note that no longer matches the filters leaves the board; the message
  stays.

A card cannot be moved, and has no **…** button:

- on a board grouped by a formula or a `file.` field: grouping by `file.folder` moves no file,
- when the file is no note,
- from and to a column whose value is a mapping, a list that holds one, or a whole number beyond
  9007199254740991, which could not be written back unchanged,
- when there is no other column to move it to,
- in the reading view. In the tab of the base and in the live preview it can be moved.

### Group by

In the tab, the button **Group by** above the board (in the message of a board without `groupBy`) names
the property of the view. It opens a list with a filter field: the properties of the notes, most used
first, then the `file.` fields and the formulas of the base; the arrow keys and Enter choose, Escape
closes. A choice writes `groupBy` with `property` and `direction: ASC` into the view; an existing
`direction` stays. Another property than before removes `groupOrder`, as its values belong to the old
one; the same property in another [form](#what-is-shown) (`Status`, `note["status"]`) keeps it. The
rest of the file stays, by the rules of the other edits of a view. A file in a form the writer cannot
change (also a comment inside a removed `groupOrder`, or an anchor in it that is used elsewhere), or
one that changed on disk, is not written, and a message with **Edit base** says so. A `base` block, an
embed and the YAML mode do not offer it.

### Differences of the board

Differences from Obsidian ([help page](https://obsidian.md/help/bases/views/kanban)): columns
cannot be dragged, a card dragged on a board grouped by `file.folder` does not move its file (see
[Moving a card](#moving-a-card)), the property to group by is chosen with
[**Group by**](#group-by) or in the YAML, there is no **+** that creates a note
in a column, no menu for the groups, and the column of the files without a value is called
**No value**, not **None**. The keys follow bases saved by Obsidian, for example
[this one](https://github.com/RAGTUX-COM/Scoria/blob/main/docs/scoria-demo/Volcanoes.base)
(`columnWidth`) and [this one](https://github.com/Vaultorial/obsidian-templates/blob/main/bases-vault/Bases/Projects.base)
(`groupBy`, `groupOrder`). The default width and the range are Nixe's own.

## Errors

The tab shows a message instead of the table for invalid YAML, a file whose keys have the wrong
shape (also a wrong `sort`, `groupBy`, `groupOrder` or `limit` of the shown view, and a wrong
`image`, `imageFit`, `imageAspectRatio` or `cardSize` of a cards view, a wrong `markers`,
`indentProperties` or `separator` of a list view, or a wrong `image`, `imageFit`, `imageAspectRatio`
or `columnWidth` of a kanban view), a file without a view, a view
that is no `table`, `cards`, `list` or `kanban`, a base outside the open vault (in a
further folder of the workspace) and when the vault index is not available. A failed read or query is
written to the log.

A syntax error, an unknown function or field, a formula that cannot be evaluated and a wrong group in
the filters of the base or of the shown view are errors too: the message names the expression, for
example ``Invalid filters: unknown function `file.hasTags` in `file.hasTags("book")`.`` The same holds
for an error that a note causes in a filter (`rating.abs()` on a text); the message names the note as
well. No row is ever hidden by a filter that could not be applied.

An error in the formula of a column stays in its cell; the other cells and rows are shown.

## How it works

In the live preview, `findBlocks` (`core/editor/live-preview-core.ts`) marks the blocks and
`BaseWidget` mounts the component through the hook `mountBase` (`features/editor/live-bases.ts`).

`BaseComponent` (`features/bases/base.component.ts`) reads the base, shows the header, holds the
state and chooses the component of the view. What it needs for that lives beside it in `features/bases/`:

| File | Holds |
|---|---|
| `base-block.ts` | a base shown in a note: `BaseBlock`, `BASE_BLOCK` and the kept answer |
| `base-embed.ts` | the `.base` file a note embeds |
| `base-rows.ts`, `base-view-choice.ts` | the rows of the result, and which view is shown |
| `base-table.component.ts` | the table: the headers with their menu and **+**, the cells, the name of a new note |
| `base-cards.component.ts`, `base-value.component.ts`, `base-covers.ts` | the cards, a value of a cell, card or list item, the covers |
| `base-html.component.ts` | the HTML of a formula: the only place that puts HTML into the page, always through `MarkdownService.sanitizeHtml` |
| `base-icon.component.ts` | the icon of `icon()`: the only file that imports `lucide`, with a dynamic import, so the icons are a chunk of their own |
| `base-list.component.ts`, `base-list.ts` | the list, and the items it makes of the rows |
| `base-kanban.component.ts`, `base-kanban.ts`, `base-group-picker.ts` | the board, the columns it makes of the rows, and **Group by** |
| `base-card-moves.ts`, `base-card-drag.ts` | the cards moved to another column: what is written, shown and undone; and the drag, which only finds the card and the column |
| `base-card.component.ts` | one card of the cards view and of the board |
| `base-views.ts` | the view switcher: add, rename, duplicate, type and delete |
| `base-sorting.ts`, `base-column-arrange.ts`, `base-column-picker.ts` | the column headers: sort, hide and move, add |
| `base-filtering.ts` | what the filter bar shows and writes |
| `base-cell-edits.ts`, `base-note-naming.ts` | edited cells, and **New note** |
| `base-links.ts` | opening the file of a row or a link |
| `base-writer.ts`, `base-write-texts.ts` | the edits of the view written to the file, and why one was not |
| `base-edit.ts`, `base-edit-view.ts`, `base-edit-group.ts`, `base-edit-types.ts`, `base-edit-text.ts`, `base-edit-verify.ts`, `base-edit-read.ts` | the writer of the YAML: the edits, their types, the text helpers, the check of a result, what is read for the view |
| `base-source-requests.ts` | the commands the tab's YAML source passes on |

The frontend reads the file (also that of an embed), or takes the text of the block, and passes it to the commands
`base_views` and `base_query` ([Tauri commands](backend/tauri-commands.md)), with the path of the
file `this` stands for. The Markdown renderer turns a `base` fence into a placeholder
(`core/markdown/plugins/base-fence.plugin.ts`, for an embed `embed.plugin.ts`); the reading view puts a base component in its place
(`features/bases/base-blocks.ts`) and destroys it before the note is rendered again (the live preview
destroys it with its widget). The Rust core (`src-tauri/src/bases/`) parses the YAML
and answers the view from the [vault index](architecture.md) (every file is in its `files` table, so
no other file is read), sorted, grouped and limited, with the
cover of each card resolved; the frontend only renders the result. Only the answer of the newest query is shown.

| In `src-tauri/src/bases/` | What it holds |
| --- | --- |
| `mod.rs` | the entry of the module: the columns of a view, `views` |
| `query.rs`, `key.rs`, `arrange.rs` | the query of a view, its sort and group keys, sorting and grouping |
| `result.rs`, `cell.rs` | the answer types, the cells |
| `summary.rs` | the built-in summaries, those of the base and those of a view |
| `parse.rs`, `filter.rs`, `formula.rs`, `cards.rs`, `list.rs`, `kanban.rs` | the file, its filters, its formulas, the settings of a cards, a list and a kanban view, and which value of a column can be written back (`kanban.rs`) |
| `expr.rs`, `expr/` | the expressions: the tree, the tokens, the parser |
| `eval.rs`, `eval/` | the evaluation, with the operators, the `file.` fields and functions, links, the items of the list functions and the bound on the work of a query (`scope.rs`), the functions with a pattern (`search.rs`) |
| `regex.rs`, `regex/` | regular expressions: the limits, the search, the translation of the JavaScript syntax (`translate.rs`); the only place that uses the crate `regex` |
| `functions.rs`, `functions/` | the functions: the table of their names and argument counts (`table.rs`), one file each for global ones, `html` and `escapeHTML` (`html.rs`, which only marks a text as HTML), `image` (`image.rs`, by the rules of `cards.rs`), `icon` (in `global.rs`; the core only passes the name, `base-icon.component.ts` has the icons) and those of a text, a list, a number, a date and a pattern |
| `date.rs`, `error.rs` | dates and durations, the errors |

An edited cell and a moved card go to `NoteEditService` (`core/file/note-edit.service.ts`), which changes the
frontmatter with `editFrontmatter` in the open editor, or writes the file with
`replace_text_file`.

The YAML of a base tab lives in the `BaseSourceService` of the tab (`core/editor/base-source.service.ts`,
one per tab like its document and editor services): it reads the file, saves with the `AutoSaver` and
`ExternalChangeTracker` of the note editor (`core/editor/editor-core.ts`) and writes with
`replace_text_file`. `BaseSourceComponent` (`features/bases/base-source.component.ts`) is the
CodeMirror editor, with the completion and the linter of `base-completion.ts` (pure functions over the text, with the names inside a list function from `base-list-names.ts` and the patterns from `base-patterns.ts`; the property names come from the command `properties`). A vault change makes the tab read the file again (`checkDisk`). The write
commands accept a `.base` file only below the vault root (`editor_write_root` in
`src-tauri/src/write.rs`); the other writers (CLI, capture, daily notes) still write notes only.
