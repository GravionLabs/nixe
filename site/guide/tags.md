# Tags

The Tags view shows every tag of your vault as a tree, with the number of notes of each.

<Screenshot src="tags-dark.png" light="tags-light.png" alt="The Tags view in the sidebar as a tree of tags with numbers, food and reading unfolded, beside the note Nixe" caption="All tags of the vault (demo vault)." />

## Open the view

Click **Tags** in the activity bar, or run **Show tags**. You can give the command a shortcut in the settings. On a phone, open the drawer with the menu button and tap the **Tags** icon; a tap on a tag shows its notes in the search of the drawer.

## Find notes by tag

- Click a tag to see its notes in [Search](./search). The tags nested in it count too: `work` also finds `work/next`.
- `Ctrl/Cmd+click`, or **Add to search** in the menu of a tag, adds the tag to what is in the search field, so you find the notes that have both.

A nested tag such as `#work/next` sits below `work`. Open and close a branch with the arrow beside it.

## Sort and filter

- Above the tree, choose **Name** or **Count**. **Count** puts the tags with the most notes first. Nested tags stay below their parent, and Nixe remembers your choice.
- Type in **Filter tags** to see only the tags that contain the text, with the tags they sit in. A `#` at the start does not matter.
- `Esc` empties the field and the branches are open or closed as before. `Down` goes to the first tag.

## Rename a tag

1. Right-click the tag, or click the **…** at the end of its row. On a phone, rest your finger on the tag. Then choose **Rename…**.
2. Type the new name and click **Rename**.

Nixe changes the tag in the text and in the `tags` and `tag` properties of every note. Nested tags follow: when `work` becomes `job`, `work/next` becomes `job/next`. A message tells you how many notes changed. Notes Nixe could not change stay as they are, and the message names them.

- **To take it back**, click **Undo** in the message. This needs a vault under Git; without Git the dialog tells you that the rename cannot be undone.
- **If the new name exists already**, both tags become one. The dialog warns you, because another rename cannot take them apart again.
- **What keeps the old name:** a `#tag` inside code, your saved searches, and `.base` files. Change those by hand.

Renaming a tag in the [Links view](./web-links) is different: it only changes your saved links.

## With the keyboard

| Key | Does |
|---|---|
| `Tab` | Goes to the tags |
| `Up`, `Down` | Moves to the tag above or below |
| `Right`, `Left` | Opens or closes a branch |
| `Enter` | Searches for the tag |
| `Ctrl/Cmd+Enter` | Adds the tag to the search |
| `F2` | Renames the tag |
| `Shift+F10` or the menu key | Opens the menu of the tag |

## Good to know

- The view follows your notes: save one with a new tag and it appears.
- The number counts notes, not how often a tag is written.
