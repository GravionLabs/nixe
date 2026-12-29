# Editor

A note opens in a CodeMirror 6 editor with a **live preview** (#243): every block is drawn except the one that holds the cursor, which shows its Markdown. There is no edit mode to switch on.
**View modes** (#377): a tab shows its note in one of three modes, `EditorService.mode` (`"live" | "source" | "reading"`, derived from `reading` and `source`). The toolbar has one segmented control (a menu below 720 px) with *Live preview*, *Reading* and *Source* (#1553: the mode read most before the rare one) that shows the mode of the active tab, and a toggle button for the properties in the document next to it (command `toggle-properties`: switches `propertiesDisplay` between `hidden` and the last shown value, `folded` when none; the default is `hidden`, #406). The settings page still sets all three values of *Properties in document*. The mode lives with the tab while the app runs; the setting *Default view for notes* (`defaultView`, replaces `sourceMode`; a stored `sourceMode: true` migrates to `source`) decides the mode of a new tab (`EditorService.applyDefaultMode`, once when the first note opens; a split copies the mode of its source tab). ⌘/Ctrl+E (`toggle-editor`) cycles live preview and source, and from the reading view returns to the editor in the mode used last; ⌘/Ctrl+Alt+E (`toggle-reading`) toggles the reading view. The commands `view-live`, `view-source` and `view-reading` back the control, the palette and View → Live Preview / Source / Reading. *Reading* is the read-only viewer: no cursor, no typing; task checkboxes still toggle the note (`task-toggle.ts`). The status bar shows *Read only* in that mode. `EditorComponent` is rendered inside `@defer`, so the CodeMirror chunk loads on first use. The mode control is disabled without an open note or while `EditorService.blocked()` (unresolved external change) holds the editor open.

## Live preview

Code: `core/editor/live-preview-core.ts` (pure line analysis), `core/editor/table-core.ts` (table cells) and `features/editor/live-preview.ts` (CodeMirror extension, in a compartment of `EditorComponent`).

- **Blocks as widgets**: code fences (below), tables, `mermaid` fences, `$$` math, callouts and lines that are only an embed or image (`![[…]]`, `![](…)`) are replaced by a widget that renders the block with the pipeline of the reading view (`MarkdownService.render`, `expandEmbeds`, `MermaidRenderer`). A block with a selection on it, its first or last character included, shows its source again; the text is never changed by this.
- **Links in a rendered block** (a table inside a callout, callout text): a click opens the link like in a table cell, with ⌘/Ctrl in a new tab; tags and same-note anchors do nothing, and the browser never follows the anchor itself.
- **Bases** (#639): `base` fences and lines that only embed a `.base` file are widgets (`BaseWidget`, hook `mountBase`) that host the base component, see [Bases](../bases.md#in-the-live-preview). The widget takes the events of its table, cards and view switcher; a click elsewhere puts the cursor into the block.
- **Tables are edited in place** (`features/editor/table-widget.ts`, model in `core/editor/table-core.ts`): every cell of a rendered table is a text field (`contenteditable`). Typing rewrites the table block as one `view.dispatch` change (one undo step, normal save) with aligned pipes; a `|` is written as `\|`. The focused cell shows its Markdown text, the others are drawn with the pipeline of the reading view. `Tab`/`Shift+Tab` move between cells (`Tab` in the last cell adds a row), `Enter` moves one cell down, `Escape` puts the cursor after the table. The context menu of a cell adds or deletes rows and columns, aligns a column and has *Edit as source* (puts the cursor into the block, so its Markdown shows). A table that is not edited is never rewritten; source mode shows the Markdown as before. A click on a drawn link of a cell opens it on `mousedown` (with ⌘/Ctrl in a new tab; a URL goes to the system browser) and cancels the following `click`, so the click listener of `tauri-plugin-opener` does not open it a second time; a Shift or Alt click opens nothing.
- **Several cursors** (#1987, `editorBehavior`): `allowMultipleSelections` with Alt+click (`clickAddsSelectionRange`, which replaces CodeMirror's Ctrl/⌘+click), Alt+Shift+drag (`rectangularSelection`), `Mod-d` of the search keymap (next occurrence) and Escape of the default keymap (back to one). A click with Alt opens no link; on a rendered block it adds a cursor. Typing, Backspace, paste, undo and autosave are CodeMirror's own; a pasted or attached file is embedded at every cursor. Format commands go through `applyFormats` (`core/editor/format-core.ts`, lines in `format-lines.ts`): a format is taken back only when every selection has it, a line or word with several cursors is changed once, link and wikilink go around every selection, and callout, table and code block need one selection (`needsOneSelection`; their commands and buttons are off, `EditorService.multipleSelections`). The toolbox shows a format as pressed only when every selection has it. Tab moves the lines of every cursor, and a completion is taken by every cursor behind the same typed text. What reads one selection takes the main one: scripts, the composer, template insert, and `Editor` of plugins (`getSelection` and `replaceSelection`).
- **Tab and Shift+Tab** (`features/editor/indent.ts`, bound in `editorBehavior`): indent and outdent the line or all selected lines, in live preview and source. A list item moves to the column where Markdown nests it (the text column of the sibling above, else the width of its own marker), and an ordered item that starts a sub-list is renumbered to 1; other lines move by the indent unit. Every Escape, also one that closes the completion or the find bar, arms CodeMirror's tab focus mode for two seconds, so the next Tab leaves the editor. Cells of a table handle Tab themselves, and Tab on a task checkbox moves the focus.
- **Auto-pairing** (`autoPair` in `features/editor/auto-pair.ts`, live preview and source, desktop and phone): `(`, `[`, `{`, `"` and a backtick get their closing partner; typing that partner moves past an inserted one, and Backspace between an empty pair removes both. It is CodeMirror's `closeBrackets`, so a bracket is paired only before a space, the end of a line or one of `)]}:;>`, and a quote or backtick not directly before or behind a letter or digit. With a selection these characters and `*`, `_`, `=`, `~`, `$` wrap it and keep it selected (typed twice: `==text==`, `[[text]]`). In a code block or inline code only `(`, `[`, `{`, `"` pair and wrap; every other character is typed as it is. A third backtick at the start of a line is not paired, so a fence can be typed. `[[` becomes `[[]]`, and the [note completion](#autocomplete) does not close that link a second time. The setting *Pair brackets and quotes* (`autoPair`, on by default, Settings → Editor) turns it off, also in the open note. The cells of a table in live preview are text fields of their own and do not pair.
- **Line numbers** (#1988, `lineNumberGutter` in `features/editor/editor-look.ts`): the setting *Show line numbers* (`lineNumbers`, off by default, Settings → Editor) or the command *Toggle line numbers* (`toggle-line-numbers`) adds CodeMirror's `lineNumbers` gutter, left of the fold arrows, in the theme compartment of `EditorComponent` (`editorLook`), so it changes in the open note. A block that the live preview draws in place of its lines has the number of its first one (`lineNumberWidgetMarker`); the warning of invalid frontmatter and hidden properties have none. The gutter lies outside `.cm-content`: the content width (*Limit reading width*) stays; a pane narrower than that width plus the gutter gives the gutter its room from the text. The space around a block widget is `padding`, never `margin`: CodeMirror does not measure a margin, and the numbers below would be off. The reading view has no editor and no gutter.
- **Inline syntax** outside the cursor's block is hidden: heading marks, `**`, `*`, `~~`, `==`, backticks, `[[ ]]` (and the target of `[[a|b]]`) and the `[` `](url)` of links. List markers are drawn as bullets, task items as a checkbox that toggles the `[ ]`. The cursor's block is the heading line, the list item with its continuation lines, or the paragraph up to the blank lines.
- **Code blocks** (#1524): a closed fence is a widget drawn by the pipeline of the reading view (`highlight.js`, then `decorateCodeBlocks`: language label and *Copy*); the fence lines do not show. *Copy* copies the code (`handleCopyClick`) and does not start editing; a click elsewhere puts the cursor on the clicked line (the first code line where the browser cannot tell it). Up and Down go into the block, on its first or last line (`enterSkippedBlock`; the other widgets are jumped over). *Wrap lines in code blocks* applies. An unclosed fence stays source, and so does a fence a plugin has a code block processor for: the live preview runs no plugin processors. While the source shows, its lines have a mono font and a background (also those of a `base` fence).
- **Frontmatter as properties block** (#375): the frontmatter is replaced by a block widget (`PropertiesWidget`) that hosts `PropertiesComponent` (`app-properties`, created with `createComponent` through the hook `mountProperties` of `EditorComponent`). Folded it is the summary line, unfolded the list of properties; the block is 0.85 em and muted. The setting *Properties in document* (default *Folded*; a stored value is kept) and the command *Toggle properties* apply as in the reading view. *Hidden* draws nothing. The component gets the frontmatter text (`sourceText`) and hands an edit to the editor (`edited`), which replaces the frontmatter lines, so the edit goes through the editor's save and undo like typing. *Edit as source* (`editSource`) puts the cursor into the frontmatter. With the cursor in the frontmatter the YAML shows, in mono at 0.85 em (`cm-live-frontmatter`); a cursor at the very start of the note does not count, so a note opens with the block. Invalid frontmatter keeps its YAML and gets a warning widget above it. The source mode always shows the YAML; the gutter fold of the frontmatter (`folding.ts`) stays.
- **Accessible names**: the text field of the note is named *Note \<title\>* (`editor.content.label`, the file name without `.md`; `noteName` in `editor-extensions.ts`, set again for every note that opens, so it follows a tab change and a rename). Each checkbox of a task line is named with the text of its task as it is drawn, without the hidden syntax; a task without text is named *Task* (`editor.task.label`). A checkbox in a rendered block (callout, embed) is named by the `<label>` the renderer puts around it and its text.
- **Cost**: the block scan runs when the text changes (a pure pass over the lines), inline marks only for the visible lines, widgets are drawn by CodeMirror only when they scroll into view.

- **Logic**: `core/editor/editor-core.ts` has no framework imports: `AutoSaver` (debounce),
  `ExternalChangeTracker`, the scroll mapping and the `[[wikilink]]` / `#tag` scanner.
  `EditorService` switches between viewer and editor.
- **Styling**: Lezer Markdown nodes get `cm-md-*` classes (heading sizes, bold, italic, code,
  dimmed syntax characters); wikilinks and tags get `cm-wikilink` / `cm-tag`. Colors are the app's
  CSS variables, the font size is `--nixe-note-font-size` (setting *Text size*, 14 px by default on the desktop, 17 px on the phone; `defaultTextSize(platform)` in `appearance-core.ts`) times the zoom. ⌘/Ctrl+click on a wikilink opens the note.
- **Saving**: ⌘/Ctrl+S writes at once; otherwise 1 s after the last change, on blur, on note
  switch, when the editor closes and when the window closes. The write is `write_text_file`:
  temp file in the same folder, then rename; the Rust side decides which paths are allowed (vault
  root, or the folder of the open note). CRLF notes keep CRLF; notes with invalid UTF-8 are not editable.
- **External changes**: the watcher cannot tell who wrote, so every text about to be written is
  tracked: the text editor and disk agree on, plus writes in flight or finished within 2 s, are ignored; anything else (even an older text restored by `git checkout`) is foreign. A foreign change is loaded at once
  when nothing is unsaved; otherwise a bar (`role="alert"`) offers *Reload* (discards the unsaved edits), *Keep mine*
  (the next save replaces the version on disk) and *Compare*, and saving is paused until one is
  chosen. *Compare* opens a dialog (`app-external-compare`) with the line diff of the disk version
  against the editor text and the same two choices. After a reload from the bar a toast offers
  *Undo* for 10 s, which puts the discarded text back as an ordinary edit that is saved. The editor cannot be closed meanwhile; switching note or closing the window saves unsaved text to `<name> (unsaved copy).md` instead of overwriting the note.
- **Missing file**: when the watcher reports the open note and it can no longer be read and `path_exists` is false, `DocumentService.missing` is set (per tab). The tab shows its name struck through with the tooltip "File not found" (`HxTabBarItem.missing`), the pane shows a bar with *Close* and, in the editor, *Save as copy* (writes the editor text to `<name> (unsaved copy …).md`). The autosave is paused meanwhile, so the note is not re-created behind the user's back. A file that returns clears the state and resumes saving.
- **Scroll**: the viewer's top block (`data-line`) becomes the editor's first line and back.

## Formatting commands

While the note of the active tab is edited (live preview or source), the palette lists these commands in the group *Edit*. None has a default shortcut (`Mod+B` is *Toggle sidebar*); Settings → Shortcuts can assign one.

| Command | Id | Effect |
|---|---|---|
| Bold, Italic | `format-bold`, `format-italic` | `**` or `*` around the selection or the word at the cursor |
| Heading 1 to 6 | `format-heading-1` … `format-heading-6` | the level of each selected line |
| Remove heading | `format-heading-none` | removes the `#` marks |
| Bullet list | `format-bullet-list` | `- ` in front of each selected line |
| Task | `format-task` | `- [ ] ` in front of each selected line |
| Quote | `format-quote` | `> ` in front of each selected line |

- Running a command again takes the format back. On several lines it is taken back only when all of them have it; else the others get it.
- Bold and italic keep each other (`***text***`). `__` and `_` count as the same formats. Without a selection or word the marks are inserted with the cursor between them. A selection over several lines is wrapped line by line, behind the list, heading or quote marker. Marks that pair across the lines of one paragraph are taken back as one. In inline code they go around the whole code span (`` **`code`** ``), since marks inside it are text; the lines of a fenced code block are left out. Text that touches a span of the same format joins it (`**foo**bar` becomes `**foobar**`).
- Bullet list, task and quote skip empty lines. A bullet becomes a task and a task a bullet; an ordered number is replaced; the indentation stays. A heading takes the place of a list marker and its indentation.
- One command is one undo step, the selection covers the same text afterwards and the focus is in the editor. Frontmatter lines are never changed.

### Insert commands

Listed like the formatting commands, only while the note is edited.

| Command | Id | Effect |
|---|---|---|
| Insert link | `insert-link` | a selected text becomes `[text](url)` with `url` selected; a selected http(s) URL becomes `[](URL)` with the cursor in the brackets; without a selection `[](url)` |
| Insert wikilink | `insert-wikilink` | a selection becomes `[[selection]]`; without one `[[]]` with the cursor inside, and the note completion opens |
| Insert callout | `insert-callout` | the selected lines, or a new line, become a `> [!note]` callout with the cursor in its text |
| Insert code block | `insert-code-block` | fences the selected lines (with a longer fence when they contain one), else an empty fence with the cursor inside |
| Insert table | `insert-table` | a table of 2 columns with a header and one body row, below the cursor line or the selection (an empty line takes it), the cursor in the first header cell |
| Insert attachment… | `insert-attachment` | a file dialog (several files); the files are copied and embedded like a drop does ([Attachments](#attachments)); cancel changes nothing |

- Callout, code block and table stand on their own lines, with a blank line to text next to them.
- Each text insert is one undo step. Nothing goes into the frontmatter: with the cursor there the insert goes below it.

Code: `core/editor/format-core.ts` (pure: `applyFormat`, and `activeFormats` for the [toolbox](#formatting-toolbox)), `features/editor/format-view.ts` (the one CodeMirror transaction), `core/commands/format.commands.ts`.

## Formatting toolbox

While a note is edited (live preview and source, not the reading view), a floating bar stands centered 16 px above the bottom edge of its pane: bold, italic, heading, bullet list, task, quote, callout, link, wikilink, attachment, table, code block, insert template. It is not shown in the mobile layout or on iOS (`core/shell/mobile-layout.ts`).

- Each button runs the command of the same name through `CommandRegistry`; the icon is `Command.icon`, the tooltip shows the title and the shortcut of the command. The heading button opens a menu: Heading 1 to 6 and Normal text (`format-heading-none`).
- A press keeps the focus and the selection of the editor. In a split it focuses its pane first, so it acts on the note of that pane.
- Bold, italic, heading, bullet list, task and quote are pressed (`aria-pressed`) when the format applies to the selection. `formatsAt` (`features/editor/format-view.ts`) reads only the lines of the selection up to the blank lines around them.
- The editor adds the height of the toolbar to the padding below the text (`--nixe-format-toolbox-space`) and to the scroll margins of CodeMirror, so the last line and the line being typed stay above it. A `ResizeObserver` follows the height when the buttons wrap in a narrow pane.
- `role="toolbar"` with one tab stop; arrow keys, Home and End move between the buttons, Escape returns to the editor.
- Hide and show: *Formatting toolbox* on Settings → Appearance → Panels (`formattingToolbox`, default on) or the command *Toggle formatting toolbox* (`toggle-formatting-toolbox`).

Code: `features/editor/format-toolbox.component.ts`.

## Folding

Headings, list items and the frontmatter fold in the editor; headings also fold in the reading view.

- **Editor**: a gutter marker (▾ / ▸) next to every foldable line, and the commands *Fold at the cursor*, *Unfold at the cursor*, *Fold all* and *Unfold all* (palette; keys `Ctrl+Shift+[` / `]` in the editor). A heading folds down to the next heading of its level or a higher one, a list item with its deeper lines, the frontmatter between its `---` lines. Code fences are skipped. Code: `features/editor/folding.ts` (CodeMirror `foldService`), ranges from the pure `core/fold/fold-core.ts`.
- **Reading view**: a marker left of each heading with content; clicking it hides the blocks below (`core/fold/viewer-folds.ts`). The same four commands act in the reading view on the heading at or above the top of the view (*fold all* on every heading); list items and the frontmatter stay open there.
- **Remembered per note**: the folded start lines are kept in `folds.json` in the app data directory (commands `read_folds` / `write_folds`, `folds.rs`), keyed by the path of the note, never in the vault. Editor and reading view share them; a line that no longer folds after the note changed is ignored. A file that cannot be read is not overwritten.

## Find and replace

- **Editor**: ⌘/Ctrl+F opens the `@codemirror/search` bar at the top (next, previous, match count,
  case, regex, whole word); ⌘/Ctrl+⌥+F opens it with the replace field, *replace* and *replace all*.
  Escape closes the bar and returns the focus to the text. The bar uses the app's CSS variables; its texts
  and announcements are in the language of the app ([i18n.md](i18n.md)).
- **Reading view**: ⌘/Ctrl+F (the `find` command) opens a bar in `ViewerComponent` that wraps the
  matches of the rendered note in `<mark class="find-hit">` and scrolls to the current one
  (Enter / Shift+Enter, ↑ / ↓). Diagrams are skipped; a match never crosses a block. The pure
  matcher is `core/find/find-core.ts`. Escape closes the bar and removes the highlights.

## Autocomplete

`features/editor/completion.ts` (sources) and `core/editor/completion-core.ts` (pure logic) add
CodeMirror completion for links and tags; nothing is offered in code.

- `[[` lists the notes of the vault, fuzzy over file names and aliases. Choosing an alias inserts
  `[[Note|Alias]]`. `[[Note#` lists the headings of the note (`[[#` those of the open note) and
  `[[Note#^` its block ids (`^id` at the end of a line); both are read from the text of the note the
  link leads to from the open one (`[[../Note#` included), so
  unsaved edits of the open note count. The link is closed with `]]`.
- The note part follows `newNotes.linkFormat` of `.nixe/config.json` (`shortest`, `relative`,
  `absolute`; the `link_format` command reads it, the same reader the rename relinking uses).
  Without the key it is `shortest`; `.obsidian/app.json` is not read (ADR 0007).
- `#` at a word start lists the vault's tags (the `tags` command) by frequency, filtered fuzzily.

## Creating, renaming and deleting notes

`VaultOpsService` (`core/workspace/`) wraps the Rust commands `create_file`, `create_dir`,
`rename_path` and `trash_path`, which refuse any path outside the vault root.

- **⌘/Ctrl+N** creates `Untitled.md` (`Untitled 1.md` … when taken) in the folder of
  `.nixe/config.json` (`newNotes.location` `current` for the folder of the open note, else
  `newNotes.folder`, else the role `inbox`), otherwise the vault root, and opens it in the editor.
- A click on an **unresolved wikilink** (in the editor or the reading view) creates the missing
  note where the link points, and the link then resolves. A target without a folder goes where
  ⌘/Ctrl+N puts a note; a `folder/Name` target is created at that path from the vault root; a
  target starting with `./` or `../` leads from the folder of the note with the link (`[[../New]]`
  in `a/b/Note.md` creates `a/New.md`). A relative target that leaves the vault creates nothing and
  shows a message. The quick switcher lists a **Create “…”** row when no note has the typed name
  ([the palette](README.md#commands-and-the-command-palette)).
- The **sidebar context menu** (right click, F2 renames inline) offers New note, New folder,
  Rename, Move to…, Delete and Reveal in Finder/Explorer. Delete moves to `.trash/` of the vault.
- **Move to…** (the menu of a file or folder, and the command *Move file to…* for the note of the
  active tab, no default shortcut) opens the palette in its choices mode as a folder chooser
  (`MoveToService`, `core/workspace/move-to.service.ts`): the root and every folder of it except
  hidden ones, filtered as you type. The folder the entry is in is not offered, nor a folder itself
  or one below it. The root is the vault, or the further root of the workspace that holds the entry;
  a root itself cannot be moved. The choice goes through `VaultOpsService.move`, as a drop does.
- The **file tree** follows the WAI-ARIA tree pattern (`role="tree"`, `aria-multiselectable`,
  `aria-selected`, one tab stop that moves with the focus). Up/Down, Home/End move the focus, Right
  expands a folder or enters it, Left collapses it or goes to the parent folder, letters jump to the
  next name that starts with them, Space toggles the selection of a row, Enter opens it, Delete moves
  the selection to the trash. Ctrl/Cmd-click toggles and Shift-click (or Shift with the arrows)
  extends the selection; Alt-click opens a note in a new tab. Dragging the selection onto a folder
  (or the empty area for the vault root) moves it, rewriting links as a rename does and listing the
  notes that change first. A move onto a name that is taken is refused before anything is moved.
- Renaming or moving a note or folder rewrites the links to it in the notes that contain them
  (`[[wikilinks]]`, `![[embeds]]`, Markdown links and images, link reference definitions and HTML
  `img src` / `a href`, [the forms](../backend/README.md#vaultmeta-and-vaultresolve)), like Obsidian's `alwaysUpdateLinks`.
  Aliases, headings and block references stay; the path form follows `newNotes.linkFormat` of
  `.nixe/config.json` (`shortest`, `relative`, `absolute`; the same reader and fallback as above). A folder rename first lists the notes
  that change and asks for confirmation. The Rust core reads the notes that link to the renamed
  files from the index, renames, and writes all of them at once, so the watcher reports one batch.
  Links in the frontmatter, code spans, fenced code and `%%comments%%` are left alone, and a
  `relative` link is written as Obsidian does but the index only resolves it by name for now.

## Templates

The command `Insert template` (open in the editor) lists the Markdown files in the template folder and inserts the chosen one at the cursor.

- **Folder:** `templates.folder` (else the role `templates`) of `.nixe/config.json`, else the setting `templateFolder`.
- **Variables** (`core/templates/template-core.ts`): `{{title}}` (note name), `{{date}}`, `{{time}}`, `{{date:FORMAT}}` and `{{time:FORMAT}}`. `FORMAT` uses Moment tokens in English (`YYYY MM DD Do dddd HH hh mm ss A Q W Z X …`, the ISO week-year `GGGG` and `GG`, the ordinals `Mo Do do DDDo Wo Qo`; text in `[brackets]` stays). The locale tokens `gggg gg ww w wo e L LL LT` give what Moment.js gives in English or German (`dateLocale`: the `language` key of `.nixe/config.json`, `de`/`de-…` is German, else English); all other names stay English. `LLL`, `LLLL` and `LTS` are not supported and stay as they are. `moment::format_moment` in the core formats the same tokens with `moment::Locale`. Without a format: `YYYY-MM-DD` and `HH:mm`; `dateFormat` and `timeFormat` of `templates.json` are not read. Other `{{…}}` text stays.
- **Frontmatter:** the template's frontmatter is merged into the note's, not inserted in the body. The note keeps its own values; empty ones and missing properties come from the template; lists are joined without duplicates. A note with invalid frontmatter is refused.

## Daily notes

`Open today's daily note` (`Mod+Shift+D`) opens the note of today and creates it first when it does not exist; `Open previous daily, weekly or monthly note` and `Open next daily, weekly or monthly note` (`daily-previous`, `daily-next`) open the nearest existing note of the kind of the open one before or after it. When the open note is of no kind, they open the nearest daily note before or after today. Code: `core/daily/`.

- **Week and month:** `Open this week's note` and `Open this month's note` (no default shortcut) create the note of the current week or month from its template when it is missing and open it. The settings are `weekly` and `monthly` of `.nixe/config.json` (`periodic_notes_config`, no fallback in the settings of the app). `core/daily/period-core.ts` builds the same path and template moment as `nixe weekly|monthly`; both run the cases of `src-tauri/tests/fixtures/periodic-notes.json` ([vault-config-schema.md](../vault-config-schema.md)).
- **From the open note:** `Open the week of this note` (`weekly-of-note`) opens the weekly note of the open daily note, `Open the month of this note` (`monthly-of-note`) the monthly note of the open daily or weekly note; the month of a week is that of its first day. A missing note is created as above. On another note they only show a message.
- **Kind of a note:** `datedReader` in `period-core.ts` reads a path as the day of a daily note or the first day of a week or month; daily wins over weekly and weekly over monthly. A weekly or monthly note lies in the folder of its section and has exactly the name the format makes: year (`YYYY YY gggg gg GGGG GG`) and week (`ww w wo WW W Wo`) or month (`MM M MMMM MMM`, `L`, `LL`) are read, and the path made from them again must be the same. A format without a year, or without a week or month, leaves the kind out, as does a section that cannot be read. When a format names two weeks alike (`YYYY-[W]ww` around New Year), the week in the year of the name wins.
- **Settings:** `folder`, `format` and `template` of `daily` in `.nixe/config.json` (`daily_notes_config`); a key it does not set comes from the settings `dailyFolder`, `dailyFormat` and `dailyTemplate`. Default: the vault root and `YYYY-MM-DD`.
- **Format:** Moment tokens as in templates. A `/` nests folders: `YYYY/MM/YYYY-MM-DD` gives `2026/03/2026-03-02.md`, and the folders are created. The day of a daily note is read from its path: year, month and day (`YYYY YY MM M MMMM MMM DD D Do`, and `L`/`LL` as the formats they stand for); with a format without them no note counts as a daily one.
- **Template:** expanded as in `Insert template` (`{{title}}` is the note name); the whole template, frontmatter included, becomes the new note. A missing template is an error and creates nothing.


## Attachments

Pasting an image or dropping a file into the editor (or the command *Insert attachment…*) copies it into the vault and inserts `![[name]]` at the cursor. Code: `attachments.rs` (commands `save_attachment`, `import_attachment`), `core/editor/attachment-core.ts`.

- **Folder:** `attachments.folder` (else the role `attachments`) of `.nixe/config.json`: missing, empty or `/` is the vault root; `./` is the folder of the open note; `./sub` a subfolder of it; any other value a fixed vault folder. The folder is created when missing; a path that leads out of the vault is refused.
- **Names:** a pasted image is `Pasted image YYYYMMDDHHmmss.png` (the extension follows the image type); a pasted or dropped file keeps its name. A taken name gets a number (`name 1.png`), nothing is overwritten.
- **Links:** the link holds the file name, or the vault-relative path when another file of the vault has the same name.
- **Inbox:** when the folder is the folder of the role `inbox` and `inbox.convert` is on (setting **Shrink photos and scans in the inbox** on the Vault page), a photo becomes a small JPEG and a scanned PDF one JPEG per page; every page gets its own `![[…]]`. A failed conversion writes the original and shows why ([backend](../backend/README.md#inbox-conversion-attachmentsrs)).
- **Dropped files inside the vault** are not copied; only the link is inserted. Dropping while the editor is closed still opens the file or folder.

## Note composer

`Extract selection to a note`, `Extract heading to a note` (the heading at the cursor and everything below it up to the next heading of the same or a higher level) and `Merge into…` are commands of the palette. Each asks for the target note (type to find one; extract also offers a typed name as a new note), lists the notes that change in a confirmation, and then runs as one batch in the backend (`vault/composer.rs`), so the watcher reports one debounced change. Code: `core/composer/`, `features/composer/`.

- **Extract:** the text goes to the end of the target (or into a new note, folders are created) and a link `[[note]]` stays; the setting `Leave an embed when extracting` leaves `![[note]]`. Links to a heading or block id that moved (`[[Source#Heading]]`, `[[#Heading]]`, `[[Source#^id]]`) name the target, `[[#Other]]` in the moved text names the source, and Markdown links with a relative path are recomputed. Not rewritten: Markdown links with a `#heading`, the frontmatter, code and comments.
- **Merge:** the open note is appended to the target without its frontmatter, every link to it names the target (in the form `newLinkFormat` asks for, heading and block kept) and the original moves to `.trash/`. The target is written first; if that fails nothing else changes.
