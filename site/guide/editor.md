# Writing notes

A note is a Markdown file. You write it where you read it: Nixe draws the formatting as you type and saves on its own.

<Screenshot src="editor-dark.png" light="editor-light.png" alt="The note Nixe in live preview: a heading, a table, a callout named Design, a code block, and the formatting toolbox at the bottom of the note" caption="A note in live preview, with the formatting toolbox below it (demo vault)." />

## Three ways to see a note

The three buttons at the top right switch the open tab between them.

| Mode | What you see |
|---|---|
| **Live preview** | The note as it will look. Only the paragraph or block you are in shows its Markdown |
| **Source** | The plain Markdown text |
| **Reading** | The finished note, without a cursor. You cannot type, but task boxes still tick |

| To | Do this |
|---|---|
| Switch between live preview and source | `Ctrl/Cmd+E`, or run **Toggle source mode** |
| Switch to reading and back | `Ctrl/Cmd+Alt+E`, or run **Toggle reading view** |
| Choose the mode of new tabs | **Settings → Editor → Default view for notes** |

Each tab keeps its own mode. Nixe saves one second after you stop typing, and when you switch notes or close the window. `Ctrl/Cmd+S` saves at once.

## Format text

The formatting toolbox at the bottom of the note has, from left to right: bold, italic, heading, bullet list, task, quote, callout, link, wiki link, attachment, table, code block and insert template.

1. Select some text, or put the cursor in a word.
2. Press a button. A pressed button shows that the text has this format already.
3. Press it again to take the format back.

Every button is also a command, for example **Bold**, **Heading 2**, **Task**, **Insert table** or **Insert attachment…**. None has a key at first; give them one under **Settings → Shortcuts**.

To hide the toolbox, run **Toggle formatting toolbox**, or turn off **Settings → Appearance & Behavior → Panels → Formatting toolbox**.

### Tables

In live preview a table stays a table while you edit it. Click a cell and type.

| Key | Does |
|---|---|
| `Tab` / `Shift+Tab` | Next or previous cell. `Tab` in the last cell adds a row |
| `Enter` | One cell down |
| `Escape` | Leave the table |

Right-click a cell to add or delete rows and columns, to align a column, or to choose **Edit as source**.

### Pictures and files

Paste a picture, or drop a file into the note. Nixe copies it into the vault and puts a link like `![[Pasted image 20261209143000.png]]` where the cursor is. A file that is in the vault already is only linked, not copied.

## Line numbers

Turn on **Settings → Editor → Show line numbers**, or run **Toggle line numbers** in the command palette, to number every line of the file in source mode and live preview. The frontmatter counts, so the numbers match those an agent, a compiler or a Git diff names. The setting is off by default.

Where the live preview draws several lines as one block (a table, a code block, a diagram, the properties), only the first line of the block is numbered, and the count goes on after it. Hidden properties show no number; the first line below them still has its number in the file. The reading view has no line numbers.

## Brackets and quotes

| You type | What happens |
|---|---|
| `(`, `[`, `{`, `"` or a backtick | The closing one is added and the cursor stays between the two |
| The closing one, where it was added | The cursor moves past it |
| `Backspace` between an empty pair | Both are removed |
| One of these, or `*`, `_`, `=`, `~`, `$`, with text selected | It goes around the text, which stays selected. Type `=` twice for `==highlighted==` |

A bracket gets its partner only at the end of a line or before a space or a mark such as `)` or `:`. A quote or backtick gets none next to a letter or digit. In code, only `(`, `[`, `{` and `"` are paired or go around a selection. In the cells of a table in live preview nothing is paired.

To type every character as it is, turn off **Settings → Editor → Pair brackets and quotes**.

## Indent lists

| Key | Does |
|---|---|
| `Tab` | Indents the line by one level: a bullet, task or numbered item becomes a sub-item. With several lines selected, all of them move |
| `Shift+Tab` | Outdents the line or the selected lines |
| `Escape`, then `Tab` | Leaves the editor: the focus moves on. `Escape`, then `Shift+Tab` moves it back |

A numbered item that starts a sub-list gets the number 1. Press `Tab` within two seconds after `Escape`; later it indents again. In a table, `Tab` moves between the cells.

## Several cursors

You can edit at several places at once. What you type, delete or paste goes to every cursor, and one undo takes it all back.

| To | Do this |
|---|---|
| Add a cursor | `Alt+click`. `Alt+click` on a cursor takes it away again |
| Select a column of text | `Alt+Shift+drag` |
| Add a cursor on the line above or below | `Ctrl/Cmd+Alt+Up` or `Ctrl/Cmd+Alt+Down` |
| Add the next occurrence of the selected text | `Ctrl/Cmd+D`. With nothing selected, the first press selects the word |
| Go back to one cursor | `Escape` |

`Alt` is `Option` on a Mac. A click with `Alt` opens no link. In live preview every line with a cursor shows its Markdown.

A button or command of the formatting toolbox works on every selection. **Insert callout**, **Insert table** and **Insert code block** need one cursor, and are off while there are several. On some Linux desktops `Alt` and drag moves the window; change that setting of the desktop to use it here.

## Properties

Properties are facts about a note, such as tags, a status or a date. They stand at the very top of the note, between two `---` lines:

```markdown
---
tags: [project, kitchen]
status: open
due: 2026-12-20
---
```

Nixe shows them as a block above the text. Click it to unfold it and change a value; **+ Add property** adds one. To see the YAML, choose **Edit as source**.

| To | Do this |
|---|---|
| Show, fold or hide the block in all notes | **Settings → Editor → Properties in document** |
| Show or hide it quickly | Run **Toggle properties**, or press its button in the toolbar |
| Edit them beside the note | Run **Show properties panel**, or open **Properties** in the rail on the right |

Click a tag in the properties to search for it.

## Fold

Headings, list items and the properties fold away. Click the small arrow left of the line.

| Command | Key in the editor |
|---|---|
| **Fold at the cursor** | `Ctrl+Shift+[` (macOS `Cmd+Alt+[`) |
| **Unfold at the cursor** | `Ctrl+Shift+]` (macOS `Cmd+Alt+]`) |
| **Fold all** | `Ctrl+Alt+[` |
| **Unfold all** | `Ctrl+Alt+]` |

In the reading view only headings fold. Nixe remembers what you folded in each note.

## Undo a rename, move or delete

In a vault with [Git](./git-sync), every rename, move, delete, extract and merge can be taken back as a whole. Press **Undo** in the message that appears, or run **Undo last vault operation** later.

## Markdown in short

Copy what you need. Everything here works in live preview and in the reading view.

### Text and headings

```markdown
# Heading 1
## Heading 2

**bold**, *italic*, ~~struck~~, ==highlighted==, `code`

%% a comment that the reading view leaves out %%
```

### Lists and tasks

```markdown
- A point
  - A point below it
1. First
2. Second
- [ ] Open task
- [x] Done task
```

See [Tasks](./tasks) for the view that collects them.

### Links and embeds

```markdown
[[Ideas]]                     link to a note
[[Ideas|my ideas]]            with other text
[[Ideas#Next]]                to a heading
[Nixe](https://example.com)   to a web page

![[Ideas]]                    show the whole note here
![[Ideas#Next]]               only one section
![[photo.png|300]]            a picture, 300 pixels wide
![[paper.pdf]]                a link to a file
```

More in [Links and backlinks](./links-and-backlinks).

### Tables

```markdown
| Part | Language   |
|------|------------|
| Core | Rust       |
| UI   | TypeScript |
```

### Callouts

```markdown
> [!tip] Good idea
> The text of the callout.

> [!warning]- Folded at first
> Click the title to open it.
```

The types are `note`, `abstract`, `info`, `todo`, `tip`, `success`, `question`, `warning`, `failure`, `danger`, `bug`, `example` and `quote`. A `-` after the type folds the callout, a `+` makes it foldable but open.

### Code

````markdown
```python
print("Hello")
```
````

A code block is drawn with syntax colours, its language and a copy button, in live preview too. Click the block to edit it; its ```` ``` ```` lines show while you are in it. **Settings → Editor → Wrap lines in code blocks** wraps long lines.

### Diagrams

````markdown
```mermaid
graph LR
  Idea --> Draft --> Done
```
````

Click a diagram to open it larger, with zoom. A diagram with a mistake shows the error and its source.

### Math

```markdown
Inline: $e^{i\pi} + 1 = 0$

$$
\int_0^1 x^2 \, dx = \frac{1}{3}
$$
```

Turn math off with **Settings → Editor → LaTeX math** or the command **Toggle LaTeX math**, for example when you write about money with many `$` signs.

### Footnotes

```markdown
Nixe saves your notes as plain files.[^1]

[^1]: Markdown, one file per note.
```

### Azure DevOps wikis

Nixe also reads a wiki of Azure DevOps as it is:

```markdown
[[_TOC_]]

::: mermaid
graph LR
  A --> B
:::

[Sub page](/Page/Sub-Page)
```

`[[_TOC_]]` shows the table of contents, links that start with `/` go from the top of the wiki, and pictures from `/.attachments/` show.

## When something goes wrong

| What you see | What to do |
|---|---|
| A bar says the note changed on disk | Another program changed it while you typed. Choose **Reload** to take its version, **Keep mine** to keep yours, or **Compare** to see both |
| The tab name is struck through | The file was deleted or moved outside Nixe. **Save as copy** keeps your text |
| The properties show a warning | The YAML between the `---` lines has a mistake. Choose **Edit as source** and fix it |
| `$` signs turn into math | Turn off **LaTeX math** |
