# Search and bookmarks

Find any note by a word in it, jump to a note by its name, and keep the notes and searches you need every day one click away.

<Screenshot src="search-dark.png" light="search-light.png" alt="The Search view in the sidebar with the query Nixe: 7 results in 5 notes, sorted by relevance, each note with its matching lines and the word highlighted" caption="A search over the whole vault (demo vault)." />

## Search the vault

1. Press `Ctrl/Cmd+Shift+F`, run **Search vault**, or open **Search** in the activity bar.
2. Type what you look for. The results come while you type.
3. Click a note to open it, or click a line to open the note at that line.

Above the results you see how many there are. Sort them by **Relevance**, **Name** or **Modified**. The button next to it folds the lines of all notes.

### What you can type

| You type | Finds |
|---|---|
| `bake` | Notes with a word that starts with *bake*: bake, baker, bakery |
| `bake bread` | Notes with both words |
| `"sourdough bread"` | The exact phrase |
| `tag:#recipe` | Notes with the tag, also `#recipe/bread` |
| `path:Projects/` | Notes in the folder and below |
| `file:meeting` | Notes whose file name contains *meeting*, upper or lower case |
| `tea OR coffee` | Notes with either one. `OR` is written in capitals |
| `(tea OR coffee) cake` | Parentheses group: notes with *cake* and with *tea* or *coffee* |
| `-(rye bread)` | Without the notes that have both words; `-(rye OR bread)` leaves out those with either |
| `bread -rye` | Notes with *bread*, without those that have a word starting with *rye* |
| `-"sour dough"` `-tag:#old` `-path:Archive/` | Without the phrase, the tag or the folder |

Combine them:

```text
tag:#recipe path:Kitchen/ "no knead"
bread OR focaccia tag:#recipe -path:Archive/
```

`OR` joins the two terms next to it, which can be words, phrases, `tag:`, `path:`, `file:`, `root:` or groups: `flour water OR milk` finds notes with *flour* and with *water* or *milk*, and `tag:#tea OR tag:#coffee` finds either tag. At the start or the end, or next to a term with a minus, it is a normal word, and so are a lower-case `or`, `AND` and `NOT`.

Parentheses group terms, and groups can hold groups: `(flour water) OR milk` finds notes with both *flour* and *water*, or with *milk*. A `(` starts a group only at the start of a term, so `f(x)` stays text. A group you have not closed yet ends with the query.

Earlier versions read parentheses as text: now `-(a b)` excludes both words together, `(a b) OR c` joins the group, and `OR` next to `tag:`, `path:`, `file:` or `root:` is no word any more. Obsidian differs: there `a b OR c` means (*a* and *b*) or *c*; here it means *a* and (*b* or *c*).

A search needs something to look for: one that a note without any of its terms would match, such as `-draft` or `-(rye bread)`, finds nothing.

The **?** button lists these operators; click one to add it to the field. Clicking a `#tag` in a note also searches for it, and so does the [Tags view](./tags).

While the field is empty, the view lists your **Saved searches** and the **Recent** searches of this session.

## Jump to a note

Press `Ctrl/Cmd+O` or run **Quick switcher**, type a few letters of the name, press `Enter`. The list shows the matching notes and, below them, the matching commands. `Enter` runs the selected row, at first the first good match: when no note matches `zoom`, typing it selects the command **Zoom in**.

If no note has the name you typed, the list also offers **Create "…"**, which creates a note with that name. It is selected at first only when no note and no command matches well; otherwise go to it with the arrow keys.

The same box does more, depending on the first character you type:

| First character | Finds |
|---|---|
| none | Notes and commands |
| `>` | Commands (`Ctrl/Cmd+P` opens it this way) |
| `@` | Headings of the open note |
| `#` | Tags; choosing one searches for it |
| `/` | Templates to insert |
| `~` | Vaults you opened before |

## Find in the note

Press `Ctrl/Cmd+F` or run **Find in note or PDF**. A bar shows the matches in the open note. `Enter` and `Shift+Enter` go to the next and previous one; `Escape` closes the bar.

## Replace in the whole vault

1. In the Search view, press **⇄** (**Replace in the vault**).
2. Type the text to find in the search field and the new text in **Replace with…**
3. Choose **Regex**, **Match case** or **Whole word** if you need them.
4. Check the list: each line shows the old and the new text. Untick a note or a single line to leave it as it is.
5. Press **Replace … in … notes** and confirm.

In a vault with [Git](./git-sync), your open changes are saved first. The replacement is then the only change under [Changes](./changes), where you can look at it or discard it.

## Save a search

A search you run often can get a name.

1. Type the search.
2. Press **+** (**Save search**) in the header of the view, or run **Save search**.
3. Give it a name and press `Enter`.

| To | Do this |
|---|---|
| Run it | Click it under **Saved searches**, or run **Search: name** in the command palette |
| Rename it | Its **…** button or right-click, then **Rename**; or `F2` |
| Delete it | **…**, then **Delete**; or `Delete`. **Undo** in the message brings it back |

The saved searches are kept in the vault, so they sync with [Git](./git-sync) to your other computers.

## Bookmarks

Bookmarks keep notes, headings and searches at hand. Open them with **Bookmarks** in the activity bar, `Ctrl/Cmd+Alt+M` or **Show bookmarks**.

| To bookmark | Do this |
|---|---|
| The open note | The star in the toolbar, or run **Bookmark the note (or remove it)** |
| A note in the file tree | Right-click it, **Bookmark** |
| A heading | Right-click it in the outline, or run **Bookmark the heading at the top (or remove it)** |
| A search | The **☆** in the Search view, or run **Bookmark the search (or remove it)** |

In the Bookmarks view:

- Click a bookmark to open the note at its heading, or to run the search.
- Drag a bookmark onto another one to put it before it, or onto a group to move it there.
- **New group** adds a group; double-click a group to rename it.
- **Remove bookmark** takes one away.

Renaming or moving a note keeps its bookmark.

## In the terminal

```bash
nixe search "sourdough"                  # the same search as in the app
nixe search 'tag:#recipe path:Kitchen/'  # with operators
```

## Good to know

- Bookmarks are stored on this computer. To share them through the vault, turn on **Settings → Vault → Files and links → Write bookmarks into the vault**. The bookmarks of Obsidian are copied into the vault once, when Nixe first opens it.
- The list of recent searches is forgotten when you quit Nixe.

## When something goes wrong

| What you see | What to do |
|---|---|
| **Indexing the vault…** | Nixe reads your notes. Wait a moment |
| **The vault index is not available.** | Reopen the vault. If it stays, look in the log (**Show log**) |
| **The search took too long. Add a word or a filter.** | The search was ended after 10 seconds. Narrow it with another word, `tag:` or `path:` |
| **Add a term to look for** | The search only excludes. Add a word or a filter outside the minus |
| **No results** for a word you know is there | Words match from their start: `ake` does not find *bake*. Check `tag:` and `path:` too |
| The save button is greyed out | The search field is empty |
