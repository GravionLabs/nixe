# Cutover from Obsidian

Nixe replaces Obsidian on the desktop when you can do a week of real work without opening
Obsidian. This page is the checklist for that week. `Mod` is ⌘ on macOS and Ctrl elsewhere;
every shortcut can be changed in **Settings → Shortcuts**.

## Daily workflows

| Workflow | The Nixe way | Check |
|---|---|---|
| Capture | `Mod+N` creates a note in the new-note folder of the vault. From a terminal: `nixe new <title>`, `nixe append --inbox <text>` (see [cli.md](cli.md)). | [x] |
| Daily note | `Mod+Shift+D` opens today's note and creates it from its template. "Open previous / next daily, weekly or monthly note" are in the palette (`Mod+P`). Folder, date format and template come from `.nixe/config.json` (`daily`), imported from `.obsidian/` when the vault is opened. | [x] |
| Template | In the editor, run **Insert template** from the palette. `{{date}}`, `{{time}}` and `{{title}}` are replaced. | [x] |
| Link | Type `[[` in the editor; click a link in the reading view to follow it; hover it for a preview. `Mod+Shift+B` shows the backlinks, `Mod+[` and `Mod+]` go back and forward. | [x] |
| Rename | Select the note in the sidebar and press `F2`, or use **Rename** in its context menu. Open a few notes that link to it afterwards and run **Vault health** (or `nixe check`) to confirm no link broke. | [x] |
| Search | `Mod+Shift+F` searches the vault (the ⇄ button adds find and replace across the vault: a diff per match, notes and matches can be unchecked, one batch after a confirmation, a Git commit first); `Mod+O` is the quick switcher; `Mod+F` finds in the open note or PDF (find and replace in the editor). | [x] |
| Attach an image | Paste or drop the image into the editor. It is stored in the attachment folder of the vault (**Settings → Files and links**) and linked. | [x] |
| Sync | `Mod+Shift+S` pulls with rebase and pushes. Auto-commit and auto-sync run on an interval and on focus (**Settings → Sync & Tools → Automatic sync**). A conflict keeps both versions and marks the note. **Git changes** shows what is uncommitted. What the vault commits and the `.gitignore` block: [vault-git.md](vault-git.md). | [x] |

Also in daily use: properties panel (edit frontmatter; fold it from the toolbar or the palette, or set *Properties in document* to Visible, Folded (default) or Hidden), outline panel (`Mod+Shift+L`), task
checkboxes in the reading view, tabs and split view (`Mod+T`, `Mod+W`, **Split tab to the right**).

## Settings in `.nixe/`

When you open a vault that has no `.nixe/config.json`, Nixe imports the new-note folder, the template
folder, the daily-note settings and the bookmarks from `.obsidian/` into `.nixe/config.json` and
`.nixe/bookmarks.json` once. Commit them with the vault. Nixe never writes `.obsidian/`, so Obsidian
still works with the vault in the cutover week; change a setting for Nixe in `.nixe/config.json`
(see [ADR 0007](adr/0007-vault-configuration-in-nixe.md)).

## The week

1. Commit the vault so it is clean, then use Nixe and Obsidian on the same vault for a week.
2. At the end of each day run `git diff` in the vault.
3. Expected: only the notes you edited. Not expected: changes to notes you did not touch
   (rewritten links, reformatted frontmatter, changed line endings) or to `.obsidian/` (Nixe must not write there; `.nixe/` is expected to change once, at the import).
   Each of those is a gap.

## Gaps

File every gap as a Bug (something Nixe does wrong) or a PBI (something Obsidian does that Nixe
does not) with the `github-issue` skill. A gap is **blocking** when it forces you to open
Obsidian for a daily workflow above.

The cutover is done when no blocking gap is open.

The gaps found in the cutover week are all closed; the table is the record of them.

| Gap | Issue | Blocking |
|---|---|---|
| A link in a table inside a callout does not open | #781 | no |
| Ctrl+click on a URL in a table cell opens it twice | #782 | no |
| A click on a link to a heading of the same note does nothing in live preview | #881 | no |
| Folders added to a vault are gone after reopening it | #855 | no |
| The file watcher loops on its own reads and the tree misses changes | #853 | no |
| New folder shows no folder in the tree | #844 | no |
| Removing a property chip turns the other list items into text | #653 | no |
| A base cannot be renamed, extended or its editor opened | #969, #960, #961 | no |
| New base says "outside the vault" when the new-note folder is the vault root | #899 | no |
| The keys do not turn the page of a book | #615 | no |
| The terminal panel cannot be hidden, renders agent CLIs badly and is not set apart from the note | #674, #673, #977, #988 | no |
| The right panel is missing | #959 | no |
| The active entry is marked differently in each list | #976 | no |
| Links: a copied URL cannot be pasted, moving needs a folder dialog, titles and collections need dialogs | #975, #974, #973, #972 | no |
| Two default shortcuts are shown for two commands each | #1024 | no |
| Links: the selected collection does not look like the selected row of the navigation | #1001 | no |
| The tooltip of the New tab button is cut off at the top | #921 | no |

## Result

The cutover week ran from 2026-11-25 to 2026-12-05 on the real vaults; since then the owner works in
Nixe only and no longer opens Obsidian. No gap was blocking: every gap above was filed and fixed as it
came up; the last one (#1001) was closed on 2026-12-08. No search missed
the note it should have found (#744).

Measured on the largest vault (248 notes, 1.2 MB without `.git`), 2026-12-05:

| What | Time |
|---|---|
| App start until the vault is shown | under 2 s (owner) |
| First search, `nixe search trading` (cold, then warm) | 0.10 s, then 0.03 s |
