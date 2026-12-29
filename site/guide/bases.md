# Bases

A base shows your notes as a table, as cards, as a list or as a board: a reading list, your projects, your recipes. It reads the **properties** at the top of the notes, so there is nothing to keep in sync. The files are those of [Obsidian Bases](https://obsidian.md/help/bases); Nixe supports most of the format.

<Screenshot src="base-table-dark.png" light="base-table-light.png" alt="A base of five books as a table with the columns file name, author, status and rating" caption="A base as a table (demo vault)." />

## Your first base

1. Give a few notes in one folder the same properties:

   ```markdown
   ---
   author: Jane Austen
   status: read
   rating: 5
   tags: [book]
   ---
   ```

2. Right-click the folder in the file tree and choose **New base of this folder**. Nixe creates a table with the properties the notes use most.

## Change it

| To | Do this |
|---|---|
| Add a column | **+** at the end of the table header |
| Hide or move a column | **⋮** in its header, or drag the header |
| Sort | Click a header; `Shift`+click adds a second one |
| Filter | **Filter** in the header of the tab, then **Add condition** |
| Change a value | Click the cell. It is written into the note |
| Add a note | **New note**. It gets the folder and the values the filters ask for |
| Add a view | **+** beside the names of the views |
| Show cards, a list or a board | Right-click the name of a view, **Show as cards**, **Show as list** or **Show as kanban** |
| Move a card of a board | Drag it to another column, or **…** on the card, **Move to** |
| Choose what a board groups by | **Group by** above the board |
| Edit the file itself | **Edit base** |

<Screenshot src="base-cards-dark.png" light="base-cards-light.png" alt="The same base as cards: each book with a colored cover, its name, author and status" caption="The same notes as cards. A property gives the cover: an image, a web address or a color." />

## A board

A view of `type: kanban` shows the notes as cards in columns, one column per value of the property you group by:

```yaml
views:
  - type: kanban
    name: Board
    groupBy: { property: status, direction: ASC }
    groupOrder: [wish, reading, read]
    image: note.cover
    columnWidth: 240
    order: [file.name, author]
```

<Screenshot src="base-kanban-dark.png" light="base-kanban-light.png" alt="A board of five books in the columns wish, reading and read, each card with a colored cover, its title and author" caption="Books as a board, one column per status." />

**Group by** above the board chooses the property: pick it from the list, and Nixe writes it into the file. Choosing another property removes `groupOrder`, because its values belong to the old one. In a note you cannot choose it.

`groupOrder` sets the order of the columns and hides the values it does not name; `null` is the column **No value**. The first entry of `order` is the title of a card.

Drag a card to another column, or choose **Move to** in its **…** menu (also with a right click or `Shift+F10`). Nixe writes the value of the column into the property of the note; **No value** empties it. The message afterwards offers **Undo** for a few seconds. When the note cannot be changed, the card goes back and a message says why.

A card has no **…** button and cannot be moved when the board groups by a formula or a `file.` field, when the file is no note, when the value of the column is a mapping, and in the reading view. Grouping by `file.folder` therefore shows your folders, but dragging a card there moves no file.

Unlike in Obsidian, you cannot drag columns or create a note in a column yet, and there is no menu for the groups. The column of notes without a value is called **No value** instead of **None**.

All your bases are in the **Bases** view (`Ctrl/Cmd+Alt+B`).

## Show a base in a note

```markdown
![[Books.base]]
![[Books.base#Shelf]]
```

The second line shows the view named *Shelf*. For a small table that belongs to one note, write the base right into it. This one lists the notes that link to it:

````markdown
```base
filters: file.hasLink(this.file)
views:
  - type: table
    name: Mentions
    order: [file.name, file.mtime]
```
````

To compare links, use `link("…")` or `this.file`. `file.links.contains(link("Ann"))` finds the notes that link to Ann, `file.backlinks.contains(link("Ann"))` the notes Ann links to.

## Examples to copy

Save the text as a file that ends in `.base` in your vault, and change the folder names to yours.

### Reading list

```yaml
# Books.base
filters: file.inFolder("Books")
properties:
  status:
    displayName: State
views:
  - type: table
    name: All books
    order: [file.name, author, status, rating]
    sort:
      - property: rating
        direction: DESC
  - type: table
    name: To read
    filters: status == "wish"
    order: [file.name, author]
  - type: cards
    name: Shelf
    image: note.cover
    imageAspectRatio: 1.5
    cardSize: 180
    order: [file.name, author]
```

### Totals below a table

`summaries` of a table shows a value below a column. It counts the rows that are shown; in a
grouped table each group heading has its own.

```yaml
# Books.base
filters: file.hasTag("book")
views:
  - type: table
    order: [file.name, price, finished]
    summaries:
      price: Sum
      finished: Latest
```

The names are `Average`, `Min`, `Max`, `Sum`, `Median` and `Stddev` for numbers, `Range` for numbers
and dates, `Earliest` and `Latest` for dates, `Checked` and `Unchecked` for checkboxes, and `Empty`,
`Filled` and `Unique` for every value.

A summary of your own is an expression over `values`, the values of the column:

```yaml
# Books.base
summaries:
  customAverage: 'values.mean().round(3)'
views:
  - type: table
    order: [file.name, rating]
    summaries:
      rating: customAverage
```

### Projects by state

```yaml
# Projects.base
filters:
  and:
    - 'file.inFolder("Projects")'
    - '!file.hasTag("archived")'
views:
  - type: table
    name: By state
    groupBy:
      property: status
      direction: ASC
    order: [file.name, due, file.mtime]
    sort:
      - property: due
        direction: ASC
```

### Recipes with a picture

```yaml
# Recipes.base
filters: file.hasTag("recipe")
views:
  - type: cards
    name: Cookbook
    image: note.photo
    order: [file.name, servings]
```

### A price per page

A formula makes a column of its own:

```yaml
# Costs.base
filters: file.inFolder("Books")
formulas:
  per_page: if(pages, (price / pages).toFixed(3))
views:
  - type: table
    order: [file.name, price, pages, formula.per_page]
```

### Clean up a text

`/pattern/flags` is a regular expression, as in JavaScript. It works in `matches`, `replace` and `split`:

```yaml
# Diary.base
filters: '/^\d{4}-\d{2}-\d{2}/.matches(file.name)'
formulas:
  month: 'file.name.replace(/^(\d+)-(\d+).*$/, "$2/$1")'
views:
  - type: table
    order: [file.name, formula.month]
```

### A colored label

`html("…")` shows its text as HTML. Put a property into it with `escapeHTML`, so that a `<` or `&` in it stays a character:

```yaml
# Tasks.base
filters: file.inFolder("Projects")
formulas:
  label: 'html("<b style=\"color: green\">" + escapeHTML(status) + "</b>")'
views:
  - type: table
    order: [file.name, formula.label]
```

Scripts, forms and style sheets are left out, as in a note.

### A compact reading list

A list shows one line per note: the first property of `order`, then the others.

```yaml
# Reading.base
filters: file.hasTag("book")
views:
  - type: list
    name: To read
    markers: number        # bullet, number or none
    indentProperties: true # each further property on its own line
    order: [file.name, author]
```

Without `indentProperties` the values stand on one line, divided by `separator` (a comma).

## Good to know

- A base without a filter shows **every** file, also images and PDFs.
- A value in a table is edited; cards, lists and boards are read only.
- Regular expressions have no look-ahead and look-behind (`(?=…)`, `(?<=…)`), unlike those of Obsidian.
- The [full reference](https://github.com/GravionLabs/nixe/blob/main/docs/bases.md) lists every function.
