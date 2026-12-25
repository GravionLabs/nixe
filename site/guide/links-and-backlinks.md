# Links and backlinks

Link your notes to each other, and Nixe shows you both ways: where a note points to, and which notes point to it.

<Screenshot src="backlinks-dark.png" light="backlinks-light.png" alt="The note Helix with the Links panel on the right: two backlinks from Home.md and Projects/Nixe.md with their lines, one outgoing link to Nixe, and the folded section Unlinked mentions" caption="The Links panel of the note Helix (demo vault)." />

## Write a link

1. Type `[[`. A list of your notes opens.
2. Type a few letters of the name. The list finds notes by their name and by their aliases.
3. Press `Enter`. Nixe writes the link and closes it with `]]`.

| You type | The list shows |
|---|---|
| `[[` | Your notes |
| `[[Ideas#` | The headings of the note Ideas |
| `[[#` | The headings of the open note |
| `[[Ideas#^` | The marked blocks of the note Ideas |
| `#` at the start of a word | Your tags, the most used first |

You can also select text and run **Insert wikilink**: the text becomes `[[text]]`.

```markdown
[[Ideas]]                   the note Ideas
[[Ideas|my list of ideas]]  the same note, with other text
[[Ideas#Next]]              the heading Next in Ideas
[[Ideas#^k3x9]]             one paragraph in Ideas

A paragraph you want to link to. ^k3x9
```

A block is marked with `^` and a name at the end of its line.

## Follow a link

- In the reading view, and in live preview on a line you are not editing, click it.
- In source mode, or on the line the cursor is in, hold `Ctrl/Cmd` and click it.
- `Ctrl/Cmd`+click opens the note in a new tab.
- `Ctrl/Cmd+[` and `Ctrl/Cmd+]` go back and forward.

A link to a note that does not exist yet is shown in another color. Click it and Nixe creates the note.

## Peek at a note

Hold `Ctrl/Cmd` and point at a link: a small window shows the note, or only the heading or block the link points to. You can scroll in it and click its links.

To see it without holding a key, set **Settings → Editor → Link preview** to **Always**, or run **Link preview: always on hover / only with ⌘/Ctrl held**. The preview also works in the Links panel and in the [graph](./graph).

## See what links here

Press `Ctrl/Cmd+Shift+B`, run **Toggle backlinks panel**, or click **n backlinks** in the status bar. The **Links** panel opens on the right.

| Section | Shows |
|---|---|
| **Backlinks** | Every note that links here, with the line of the link. Click to open the note at that line |
| **Outgoing links** | The links in this note. A link to a missing note is marked **unresolved** |
| **Unlinked mentions** | Notes that name this note in plain text but do not link it. **Link** turns the mention into a link |

The rail on the far right switches the panel between **Outline**, **Properties**, **Links** and **Related**.

## Related notes

Run **Toggle related notes panel**, or open **Related** in the rail. It lists the notes closest to the open one, the closest first. Each entry says why, for example that the notes link to each other, that a third note links to both, or that they share tags.

## The outline

Press `Ctrl/Cmd+Shift+L` or run **Toggle outline panel**. It lists the headings of the note; click one to jump there. The heading you are reading is marked.

The buttons **H1**, **H2**, **H3** and **All** show the headings down to that level. Right-click a heading to bookmark it (see [Search and bookmarks](./search)).

## Rename without breaking links

Rename a note in the file tree (right-click, or `F2`) or move it into another folder: drag it, or choose **Move to…** in its menu. Nixe rewrites every link to it in all notes, including links to its headings and blocks. When you rename or move a folder, Nixe lists the notes that will change and asks first.

## Split and merge notes

A note grew too long, or two notes say the same thing? Use these commands:

| Command | What happens |
|---|---|
| **Extract selection to a note** | The selected text moves into another note; a link to it stays in its place |
| **Extract heading to a note** | The heading at the cursor moves, with everything below it up to the next heading of the same level |
| **Merge into…** | The open note is added to the end of another one, links to it now point there, and the old note goes to the trash of the vault |

1. Run the command.
2. Type the name of the target note. For extract, a new name creates a new note.
3. Check the list of notes that will change, and confirm.

To leave the moved text visible where it was, turn on **Settings → Vault → Files and links → Leave an embed when extracting**. Then `![[note]]` stays instead of `[[note]]`.

In a vault with [Git](./git-sync), **Undo** in the message, or **Undo last vault operation**, takes a rename, move, extract or merge back.

## In the terminal

```bash
nixe backlinks "Ideas.md"     # who links here
nixe links "Ideas.md"         # what Ideas links to
```

## Good to know

- Nixe reads the same `[[links]]` as Obsidian, so a vault works in both.
- How a new link is written (only the name, or the path) follows the vault's link format; see [Vault configuration](./vault-config).
- Links in code and in comments are not counted and not rewritten.
