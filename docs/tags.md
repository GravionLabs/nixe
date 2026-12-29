# Tags

The view *Tags* of the activity bar shows all tags of the vault as a tree with the number of notes
(#2105). It is below *Tasks* in an open vault; the command *Show tags* (`show-tags`) opens it and can get a shortcut. The phone
layout has it as a section of the drawer ([below](#phone), #2107).

![The Tags view with two unfolded tags](../site/public/screenshots/tags-light.png)

The additional folders of a workspace are not listed.

## The tree

- The rows are those of `tag_tree` of the index: every tag and every parent of a nested tag, each
  once regardless of case. A row shows the last part of the tag and the number of notes with the tag
  or a tag below it (`total`). The tooltip and the accessible name give the full tag and the number;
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

## Phone

The drawer has the section *Tags* after *Tasks*, with the same view; *Show tags* opens the drawer
there. A tap on a tag switches the drawer to the search with the notes of the tag, and the drawer stays
open. The rows and fold buttons have the touch sizes of the other lists (the name starts after the
2.75rem wide fold button), and the filter field has a text of 16px, so iOS does not zoom.

## Updates and states

The view reads again whenever the index changed, so a saved note shows its tags without a reload
button; the rows stay until the new ones are there. It shows placeholders while the index is built,
*No tags* for a vault without any, and an error with *Retry* when the read fails. It never writes a
note.

## Rename a tag

The command `rename_tag` (#2108) renames a tag in all notes; the app has no menu entry for it yet.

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

`.base` files, saved searches and the prompts of scripts keep the old name.

## Code

`src/app/core/tags/tag-tree.ts` turns the rows into the tree, sorts and filters it (pure),
`tags.service.ts` holds the
state and is the only place that calls the backend, `src/app/features/tags/` shows it.
