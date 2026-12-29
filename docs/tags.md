# Tags

The view *Tags* of the activity bar shows all tags of the vault as a tree with the number of notes
(#2105). It is below *Tasks* in an open vault; the command *Show tags* (`show-tags`) opens it and can get a shortcut. The phone
layout has it as a section of the drawer ([below](#phone), #2107).

![The Tags view with two unfolded tags](../site/public/screenshots/tags-light.png)

The additional folders of a workspace are not listed.

## The tree

- The rows are those of `tag_tree` of the index: every tag and every parent of a nested tag, each
  once regardless of case. A row shows the last part of the tag and the number of notes with the tag
  or a tag below it (`total`), and at its end the button **…** for the [menu](#the-menu-of-a-tag). The tooltip and the accessible name give the full tag and the number;
  where notes come from nested tags, also how many have the tag itself.
- A tag with nested tags has a button to fold and unfold it. All start folded; what is unfolded stays
  while the vault stays open.
- The roles are `tree` and `treeitem` with level and expanded state.

## Sort and filter

- A control above the tree chooses *Name* (default) or *Count*. The order applies to the siblings of
  every level. By name case does not count, numbers go by value and the rules are those of the app's
  language; by count the highest `total` stands first, equal ones by name. The choice is kept in
  `localStorage` (`nixe.tags.sort`); an unknown value gives *Name*.
- The field filters while typing: a tag stays when its full tag contains the text, without regard to
  case; one leading `#` is ignored. The parents of a match stay and are unfolded, and their fold
  buttons are disabled; what the user had unfolded is not changed and applies again once the field is
  empty. When nothing matches the view shows *No tags match the filter*.
- Escape empties the field, Down moves to the first row. The text stays while the vault stays open.
- Control and field show only when the vault has a tag.

## Keys and clicks

| Input | Does |
|---|---|
| Click, Enter | Opens the Search view with `tag:#<tag>` (`tag:"<tag>"` for a tag with a blank) and puts the query into the recent searches |
| Ctrl/Cmd+click, Ctrl/Cmd+Enter | Adds the tag to the query of the search, unless it holds it already, and opens the Search view |
| Tab | Reaches the rows |
| Right, Left | Unfolds and folds; on an unfolded tag Right goes to the first nested one, and on a tag that is folded or has none below Left goes to the parent |
| Up, Down | Moves between the rows |
| F2 | Opens the dialog *Rename tag* |
| Right click, menu key, Shift+F10, the **…** button; a long press on the phone | Opens the menu of the tag |

### The menu of a tag

| Entry | Does |
|---|---|
| Rename… | Opens the dialog [*Rename tag*](#rename-a-tag) |
| Add to search | The same as Ctrl/Cmd+click |

The menu gives the focus back to the row before its entry starts.

## Phone

The drawer has the section *Tags* after *Tasks*, with the same view; *Show tags* opens the drawer
there. A long press (half a second) on a tag opens its menu. A tap on a tag switches the drawer to the search with the notes of the tag, and the drawer stays
open. The rows and fold buttons have the touch sizes of the other lists (the name starts after the
2.75rem wide fold button, the **…** button is as wide), and the filter field has a text of 16px, so iOS does not zoom.

## Updates and states

The view reads again whenever the index changed, so a saved note shows its tags without a reload
button; the rows stay until the new ones are there. It shows placeholders while the index is built,
*No tags* for a vault without any, and an error with *Retry* when the read fails. Only the rename of a
tag writes notes.

## Rename a tag

**Rename…** in the menu of a tag, or F2, renames it in all notes of the vault (#2109). The dialog has
one field with the full tag, selected, and says:

- in how many notes the tag or a tag below it is, and that nested tags follow;
- when the new name is another tag that exists (in any case), that both become one and that a rename
  cannot take them apart again;
- in a vault without Git, that the rename cannot be undone.

Blanks around the name and one leading `#` are dropped. A name that is no tag shows its fault at the
field and nothing runs (`tag-name.ts`; the core checks again). A refusal of the core shows there as
well. The same name closes the dialog. While the rename runs the button shows it, and the dialog
cannot be closed.

`TagRenameService` runs one rename at a time, in this order:

1. The text of every open note, in both panes, is written. When one cannot be written (a failed save,
   an open conflict), nothing is renamed and the dialog names the note.
2. `rename_tag` runs.
3. The file tree, every tab with a changed note and the Tags view are read again. In a vault that is
   not watched the index starts again.
4. A message says how many notes changed, with **Undo** when the operation made a commit. When notes
   were skipped, it says how many, names them and stays until it is closed; the reasons are in the log.

When another vault opens meanwhile, the rename does not start, or its result changes neither the view
nor the messages of the new vault.

Unfolded branches stay unfolded under the new name, and the parents of the new name unfold. The
renamed tag takes the focus once the index lists it, unless the user moved the focus meanwhile. A
filter that would hide it is emptied.

### What changes in the notes

The command `rename_tag` (#2108) does the rename:

- In the body a tag changes wherever the index sees one. Code (fenced and indented blocks, and code
  spans, also on several lines of a paragraph; each cell of a table is a text of its own), comments (`%%` and HTML), headings
  such as `# work`, web addresses, HTML tags with their attributes and the targets of links, also of
  link definitions (`[a]: #work`), hold no tag and stay. The index reads a tag in the text of a
  Markdown link (`[#work](a.md)`), so that one changes. A comment inside a tag stays, behind the new
  name.
- In the frontmatter the properties `tags` and `tag` change (in any case). A text stays a text; a
  list is written as a block list, its numbers as texts. When a tag of the frontmatter changes, no
  tag is listed twice in these properties afterwards. A comment behind an item of a block list stays
  there; a note where an item with a comment would be left out is skipped.
- Nested tags follow (`work/next` becomes `job/next`), and case does not matter for finding.
- With a new name below the old one (`work` to `work/old`), a tag that is already at or below the
  new name stays, so a second run changes nothing.
- Notes in hidden folders and ignored files are left out.
- A note that is no UTF-8 text, cannot be written, or whose frontmatter cannot be changed without
  damage stays as it is and is named in the result. This includes a frontmatter that is no valid
  YAML and holds the old name anywhere.
- In a Git vault it is one commit that Undo takes back. Without Git there is no undo.

`.base` files, saved searches, the filters of the graph and the prompts of scripts keep the old name.

The rename of a tag in the Links view is another one: it changes link notes only
([links.md](links.md#actions-on-a-tag)).

## Code

`src/app/core/tags/tag-tree.ts` turns the rows into the tree, sorts and filters it (pure),
`tags.service.ts` holds the
state and reads it from the backend, `tag-name.ts` checks a new name (pure) and `tag-rename.service.ts` runs
the rename; it is the only caller of `rename_tag`. `src/app/features/tags/` shows the view, its menu
(`tag-menu.ts`) and the dialog (`tag-rename-dialog.component.ts`).
