# Command line

`nixe <path>` and `nixe -` open the viewer. The subcommands below read the vault index
instead: they start no window, print to stdout and report errors on stderr. Without `--json`
the output is plain text; with it, JSON whose shape is listed below.

The first argument decides: `nixe search` is the subcommand, `nixe ./search` opens a file
named `search`.

| Command | Prints |
|---|---|
| `nixe search <query>` | Notes matching the query, best first (at most 50), with up to 3 matching lines each. Same syntax as the in-app search: words match as prefixes, `"a phrase"`, `tag:#name`, `path:folder/`, `file:name` (part of the file name, any case), `/regular expression/`, `[property]` and `[property:value]`, an upper-case `OR` between two terms or groups, parentheses that group, and a leading `-` that excludes (`-word`, `-"a phrase"`, `-tag:#x`, `-path:dir/`; a query of exclusions alone finds nothing; see [Query syntax](#query-syntax)). Highlights are found too (`highlight` in `--json`; [highlights.md](highlights.md#index-and-search-828)). |
| `nixe backlinks <note>` | Links that point to the note (a note linking to itself excluded). |
| `nixe links <note>` | Links, embeds, Markdown links and images and HTML `img`/`a` inside the note, with their resolved target. |
| `nixe tags` | Every tag with the number of notes using it, most used first. Tags that differ only in case are one; filtering by a tag (`--tag`, `tag:`) ignores case too. |
| `nixe notes [--tag <tag>]… [--path <prefix>]` | Notes carrying every given tag (nested tags match) below the vault-relative path prefix, sorted by path. |
| `nixe tasks [text] [--path <prefix>] [--tag <tag>]… [--done]` | The open tasks as `path:line  [ ] text`, sorted by path and line; see [Tasks](#tasks). |
| `nixe props <note>` | The typed frontmatter properties of the note. |
| `nixe bases` | Every `.base` file with its views; see [Bases](#bases). |
| `nixe base <file> [--view <name>]` | The rows of one view of a base; see [Bases](#bases). |
| `nixe eval <set.json>` | The hit rate of the search over an evaluation set; see [Search evaluation](#search-evaluation). |

## Query syntax

The app's Search view, the graph filter, `nixe search` and the MCP `search` share one parser
(`src-tauri/src/index/query.rs`).

| Written | Finds |
| --- | --- |
| `word` | Notes with a word that starts with it |
| `"a phrase"` | The exact phrase |
| `a OR b` | Either of the two terms or groups next to an upper-case `OR`: `a b OR c` is `a` and (`b` or `c`), and `tag:#tea OR tag:#coffee` finds either tag |
| `(a b)`, `(a OR b)` | A group: `(a b) OR c` finds notes with both `a` and `b`, or with `c`. Groups nest |
| `-(a b)`, `-(a OR b)` | Leaves out the notes with both; with either |
| `-word`, `-"a phrase"` | Leaves out the notes with it |
| `line:(a b)`, `line:word`, `line:"a phrase"` | Notes with one line that satisfies the group, word or phrase |
| `section:(a b)` | Notes with one section that satisfies it: a heading with the text up to the next heading of any level, or the text before the first heading |
| `task:(a b)`, `task:word`, `task:"a phrase"` | Notes with one task whose text satisfies the group, word or phrase |
| `task-todo:…`, `task-done:…` | The same among open (`[ ]`) or done (`[x]`, `[X]`) tasks only |
| `task:""`, `task-todo:""`, `task-done:""` | Notes with any such task |
| `/expression/` | Notes whose text matches the regular expression, see below |
| `tag:#name`, `-tag:#name` | Notes with (without) the tag or a tag nested below it |
| `path:dir/`, `-path:dir/` | Notes (not) below the vault-relative prefix |
| `file:name`, `-file:name` | Notes whose file name, without its folder, (does not) contain `name`, any case |
| `root:name`, `-root:name` | Notes of (not of) a folder of the workspace; ignored by a search in one vault |
| `[name]`, `[name:]` | Notes with the frontmatter property, also when its value is empty |
| `[name:value]`, `-[name:value]` | Notes whose property (does not) equal `value` as text (text, number, `true` or `false`, date `2026-12-24`) or whose list has such an item |

A query that a note without any of its terms would satisfy finds nothing: `-a`, `-(a b)`, `(-a)`,
`a OR (-b)` or `line:(-a)`.

`line:` and `section:` stand at the start of a term; before a blank, the end or the `)` of a group
they are a word. Inside their parentheses words, phrases, `OR`, the minus and nested groups work;
`line:(a -b)` needs a line with `a` and without `b`, and an operand or filter there is text. Words
compare as in the rest of the search: by their start, without regard to case and accents. The
frontmatter is in no section (its lines count for `line:`), and a `#` line in a code block or a
comment is no heading. A hit shows the lines that satisfy `line:`, and the lines with a term in the
sections that satisfy `section:`. These searches read the text of the notes that hold the words.
`-line:(a b)` leaves out the notes where one line holds both.

`task:`, `task-todo:` and `task-done:` are written like `line:`, with the same rules inside their
parentheses, and also take `""`: any task. What a task is follows [Tasks](#tasks), but the notes of
the template folder count, as they do in every search. Only the text behind the checkbox is compared.
A hit shows the lines of the matching tasks with the terms marked, without a mark for `""`.
`-task-todo:""` leaves out the notes with an open task; like every exclusion it needs a term beside it.

`/expression/` is a regular expression over the text of a note, frontmatter included; the title is
not searched. Upper and lower case are equal unless the expression says `(?-i)`, and `^` and `$`
stand for the bounds of a line. It may hold blanks, quotes and parentheses; `\/` is a slash in it.
A `/` opens one only at the start of a term, and only when the next `/` without a backslash is
followed by a blank, `)` or the end, so `/usr/bin/`, `1/2`, `and/or` and `/open` stay text. It
combines with all other terms (`-/x/`, `/a/ OR b`, `section:/a/`, `task-todo:/a/`). A hit counts
and shows the lines where a match starts, marked up to the end of the line; an empty match (`/x*/`)
finds the note and marks nothing. The text is read of the notes the other terms leave over only; a
newer search of the app and the time limit of 10 seconds end it between two notes.

The syntax is that of the Rust crate [`regex`](https://docs.rs/regex/latest/regex/#syntax), with a
compiled size of at most 1 MiB. An expression that is none, one above that size and one with a
backreference or look-around finds nothing and says why: the Search view shows the reason under the
field, `nixe search` prints it and exits with 2, the MCP `search` returns it as an error, and `nixe
eval` names the query and exits with 1. Until this syntax, `/word/` looked for the word. Unlike in
Obsidian there are no backreferences, no look-around and no `path:/…/`. The vault replace does not
use this syntax: it reads the search field literally or with its own **Regex** switch, and keeps
the slashes.

`(` opens a group only at the start of a term: at the start of the query, after a blank, a minus or
another `(`. So `f(x)`, `NEAR(c d)` and a parenthesis inside quotes are text. A group that is not
closed ends with the query, an empty one says nothing, and groups below 64 levels are not opened.

A property filter is a `[` at the start of a term (where a `(` would open a group) whose `]` is
followed by a blank, `)` or the end. The first colon ends the name; name and value ignore case and
may hold blanks (`[due date:next week]`). A value in quotes may hold `]`, `:` and `[`:
`[person:"[[Anna]]"]`. Other brackets are text: `[[Note]]`, `[ ]`, `[]`, `[text](url)`, `a[1]`, a
bracket that is not closed, one inside quotes and one with a `[` outside quotes. Highlight files
have no properties, and a query of properties alone lists the notes by path, without matching lines.

`OR` joins words, phrases, `tag:`, `path:`, `file:`, `root:`, property filters and groups. It is a word at the start or
the end of the query or of a group and next to a term or group with a leading minus. Everything else
is text too: a lower-case `or`, an `OR` inside a phrase, `AND`, `NOT`, `col:x` and `*` never reach
FTS5 as syntax. There are no regular expressions.

Changed with the task operators: `task:call` looked for the words *task call* before, and
`task-todo:call` and `task-done:call` for theirs; in quotes (`"task call"`) they still do.

Changed with the scopes: `line:word` and `section:word` looked for the words *line word* and
*section word* before; in quotes (`"line word"`) they still do. Obsidian has `block:` too.

Changed with the property filters: `[x]` or `[done]` looked for a word before; the word is found
without the brackets or in quotes. Obsidian has more here: `[name:null]`, `<` and `>`, and `OR`
inside the brackets.

Changed with the groups: `-(a b)` excludes both words together, `(a b) OR c` joins the group, and
`OR` next to an operand is no word any more. Obsidian differs: there `a b OR c` is (`a` and `b`) or
`c`.

## Tasks

`nixe tasks` lists the task lines of the notes: a list item (`-`, `*`, `+`, `1.`, `1)`), also
indented or in a quote, followed by `[ ]` (open) or `[x]` / `[X]` (done). Other marks such as `[/]`
are no tasks. Frontmatter, fenced code, `%%comments%%`, highlights and the notes of the template
folder are left out.

- `text`: a part of the task text, case-insensitive. Several words are one text with spaces.
- `--path <prefix>`: only notes below the vault-relative path prefix.
- `--tag <tag>` (repeatable, all must match): a tag on the line of the task or in the frontmatter
  of its note; nested tags match, case does not matter. An inline tag elsewhere in the note does
  not count.
- `--done`: also the done tasks (`[x]`).

No task prints nothing (`[]` with `--json`) and exits with `0`.

## Bases

`nixe bases [--vault <dir>] [--json]` and `nixe base <file> [--view <name>] [--vault <dir>]
[--json]` answer the [bases](bases.md) of one vault without the app. They write nothing into the
vault.

`nixe bases` prints one line per `.base` file, sorted by path, with its views; a view without a
name is `View <n>`, its place in the file counted from 1:

```
Notes.base  All notes (table), By publication (table), Gallery (cards)
```

A base without a view prints its path alone. One that cannot be read or parsed has
`Error: <message>` in place of the views, the others follow and the exit code stays `0`. Hidden
files and files that `.gitignore` excludes are not listed.

`nixe base <file>` prints the rows of one view, with its columns, order, grouping and limit
([shape](#base)).

- `<file>`: a vault-relative path or a unique name, with or without `.base`, ignoring case.
- `--view <name>`: the view of that name, first exactly, then ignoring case; a view without a name
  is `View <n>`. Without it, the view the tab starts with: the first `table` view, else the first.
  Only `table`, `cards`, `list` and `kanban` views can be answered; a `list` view prints and answers
  like a table view with the same keys, a `kanban` view like a grouped table.

The text is a header line with the column labels and one line per row, the cells separated by a tab
(not aligned; `column -t -s $'\t'` aligns them). Lists are joined with `, `, a link shows its
text, [HTML](bases.md#html) its source, an [image](bases.md#images) its path or address, an [icon](bases.md#icons) its name, a checkbox is `true` or `false`, a missing value is empty and a formula that fails is
`Error: <message>`. A control character in a cell or a label, such as a tab or a line break, becomes
a space. In a grouped view a line `<label>: <value> (<rows>)` stands before the rows of each group,
also for a group of `groupOrder` without rows; the group without a value is `No value`.

`this` is the base file, as in its tab, and `format()` follows the language of the vault. Parts
that are [not applied](bases.md#not-supported-yet) are named on stderr
(`nixe: warning: Not supported yet, so not applied: column file.nope`) and the rows still print. The text
output does not show the [summaries](bases.md#summaries) of a view; `--json` has them.

It exits with `1` for an unknown base (`Base not found: <file>`, also a name that several bases
have) or view (`View not found: <view> in <path>`), a path outside the vault and an
[error of the base](bases.md#errors); with `2` for wrong arguments, among them several vaults.

## Search evaluation

`nixe eval <set.json> [--vault <dir>] [--json]` runs every query of an evaluation set through the
same search as the app and `nixe search` over one vault, and reports for each case the rank of the
expected note and, in total, how many cases have it in the first 5 and in the first 10. A note
that the search does not return (it returns at most 50) is `not found`. The format of a set and
where to keep one is in [evals/README.md](../evals/README.md#search).

```
        1  Index.md  vault index
not found  Links/Unread Page.md  bookmark to read later
in the first 5: 1/2 (50.0 %)
in the first 10: 1/2 (50.0 %)
```

It exits with `0` when it ran, whatever the rates are; with `1` when the set cannot be read or
does not fit its schema (the message names the case); with `2` for wrong arguments. `--json` prints
one object ([shape](#eval)), with the cases in the order of the set, so two runs can be compared
with `diff`.

## Version

`nixe version` prints the version of Nixe (`1.26.0`), `nixe version --json` prints `{"version":"1.26.0"}`; exit 0, no window, no data directory needed. Another argument is a usage error (exit 2).

## Vault profiles

`nixe vault` sets a vault up without the app window (ADR 0019); `/vault-setup` calls it. It
installs no skills and does not change roles. `/vault-setup` needs Nixe 1.26.0 or newer and
checks it without starting the app, see [skills/vault.md](skills/vault.md#probing-nixe).

| Command | Does |
|---|---|
| `nixe vault profiles [--json]` | Lists the built-in profiles, then your [own ones](vault-profiles.md#own-profiles), then those of the [Git repositories](vault-profiles.md#profiles-from-a-git-repository) added in the app: id, name and languages; `--json` adds the description, the skills and `source` (`builtin`, `own` or `fetched`) of each, for a fetched one also `repository` and `droppedSkills`. A faulty own profile is left out and named with its folder and the reason on stderr (exit 0). |
| `nixe vault setup <profile> [--language <code>] [--vault <dir>] [--dry-run] [--json]` | Applies the profile to `--vault`, else the current folder, and prints the report: `created`, `kept` or `updated` per path (the rules file and `.nixe/config.json` are merged into, so `updated`). `--json` prints the report as an object (`profile`, `version`, `language`, `paths`, `notices`). `--dry-run` runs the same checks, prints the report of what would happen and writes nothing; for a profile of a Git repository it also prints the rules for agents (`rules` in `--json`). |

Without `--language` the language of the vault is used, else `en`. A profile only adds what the
vault lacks; a second run reports `kept` for what exists. `--vault` and the current folder must
exist. `setup` names the folder itself and does not search parent folders for a vault.

Exit codes of `nixe vault`: `0` done, `1` the folder cannot be used, `2` wrong arguments, `3`
setup refused (unknown profile, another language than the vault's, an invalid configuration).
Each has a message on stderr, and a refusal writes nothing.

## Health check

`nixe check [--exclude <dir>]… [--json]` prints the vault health report, the same one the
`Vault health` view shows (command palette: "Vault health"), and exits with `1` when the
vault has broken links or links to a missing heading or block, so it can run in CI or a
pre-commit hook.

| Section | Lists |
|---|---|
| Broken links | Links, embeds, Markdown links and images and HTML `img`/`a` that resolve to no file (missing or ambiguous), with note, line and the linking line. |
| Missing headings and blocks | Wikilinks and embeds whose note exists but lacks the heading (`[[Note#Heading]]`) or block id (`[[Note#^id]]`), listed like broken links (`missingAnchors` in `--json`, `target` with the `#` part). Headings compare without case and without the characters a link cannot hold; `Outer#Inner` needs both headings. Block ids compare exactly. Markdown links with a `#fragment`, `#highlight=<id>` passage links and fragments of other files (`doc.pdf#page=2`) are not checked. |
| Orphan notes | Notes with no link to or from another note. Daily, weekly and monthly notes never count: names in the format of `daily`, `weekly` or `monthly` in `.nixe/config.json` below the folder of that section (without one the `journal` folder role; defaults `YYYY-MM-DD`, `gggg-[W]ww`, `YYYY-MM`, and without a folder any folder) that name an existing day, week or month. The app settings are not read. A daily format without year, month and day, or a weekly or monthly format without year and week or month, names no dated note. |
| Duplicate basenames | Notes sharing a name (case-insensitive), which makes `[[name]]` ambiguous. |
| Unused attachments | Non-Markdown files that no note links or embeds: wikilinks and `![[embeds]]`, Markdown links and images (also link reference definitions) and HTML `<img src>` and `<a href>` count. Uses outside notes (bases, canvas) do not. Hidden paths (`.something/`) and `.base` files ([bases](bases.md)) are skipped. |
| Large attachments | Non-Markdown files above 5 MB, used or not, biggest first with their size (`largeAttachments`, size in bytes, in `--json`). Hidden paths are skipped. Nothing is changed or removed. |

`--exclude <dir>` (repeatable) leaves a vault-relative folder and everything below it out of
every section, for example `templates` or `archive`. In the app the folders are set in the
excluded-folders field of the view (setting `healthExclude`). The report is computed from the
index with a few queries: under a second for 2000 notes.

### Dead links

`nixe check --links [--force]` also requests the `url` of every `type: link` note
([links.md](links.md)) and lists the dead ones as a fifth section, `Dead links`, with the
closest [Wayback Machine](https://archive.org/wayback/available) snapshot when there is one. It
exits with `1` when a link is dead. The plain `nixe check` never touches the network. The
`Vault health` view has the same check behind its "Check links" button.

- A request is HEAD, then GET when the server answers 405 or 403. A link is dead on 404, 410, a
  DNS failure or 3 timeouts (10 s each). Every other answer, such as 5xx or a refused connection,
  does not count as dead.
- Offline is no verdict. When host names do not resolve or requests time out, and the run reaches
  no host at all (no link host and not the Wayback API), no link is reported as dead and nothing is cached: `check`
  prints the rest of the report without the `Dead links` section (`--json` without `deadLinks`)
  and exits with `1` and an error that names the missing network. Older cached results stay. The
  `Vault health` view shows the network error and keeps the list of the run before.
- A temporary resolver failure ("temporary failure in name resolution", on Windows the error
  11002) is no verdict either: the
  link is not cached and the next run requests it again.
- At most 4 requests run at the same time and requests to one host are 1 s apart (constants in
  `src-tauri/src/links/dead.rs`).
- Results are cached with their check date in the app data directory (`link-check/`), never in the
  vault. A link checked within 7 days is not requested again; `--force` (the "Check all again"
  button) requests every link.
- With `--json` the object gets a `deadLinks` array of `{source, url, reason, snapshot, checked}`
  (`reason`: `404`, `410`, `dns` or `timeout`).

With `--json` the report is one object:

```json
{
  "brokenLinks": [{ "source": "Index.md", "line": 8, "target": "Missing", "kind": "link", "context": "- [[Missing]] stays unresolved" }],
  "missingAnchors": [{ "source": "Index.md", "line": 9, "target": "Note#^gone", "kind": "link", "context": "- [[Note#^gone]]" }],
  "orphans": [{ "path": "Frontmatter.md", "title": "Frontmatter" }],
  "duplicates": [{ "name": "Twin", "paths": ["folder/Twin.md", "other/Twin.md"] }],
  "unusedAttachments": []
}
```

## Capture

`new` and `append` write to the vault. They print the absolute path of the note and need no
index.

| Command | Does |
|---|---|
| `nixe new <title> [--folder <dir>] [--open]` | Creates an empty note `<title>.md` and never replaces one (exit 1 when it exists). The folder is `--folder` (vault-relative, created if missing), else the new-note folder of `.nixe/config.json`, else the vault root. `--open` then opens the note in the viewer. |
| `nixe append <note> [text]` | Appends the text (the remaining arguments joined by a space, or stdin when there are none) on its own line(s). A missing note is created: `a/b` is a path in the vault, a bare name goes to `--folder` or the new-note folder. |
| `nixe append --inbox [text]` | Appends to `Inbox.md` in the inbox folder: the new-note folder of the vault when it sets one, else `Inbox/`. |
| `nixe daily [--append <text>]` | The daily note of today: folder, date format and template come from `.nixe/config.json` (the app settings do not reach the command line; the defaults are the vault root and `YYYY-MM-DD`). A missing note is created from its template; a template that is a link out of the vault is an error. With `--append` the text goes on its own line at the end and nothing opens; without it the note opens in the viewer. Prints the path. |
| `nixe weekly [--append <text>]` | The note of this week, like `nixe daily`, from the section `weekly` of `.nixe/config.json` (defaults: the folder of the role `journal`, else the vault root, and `gggg-[W]ww`). Each day of the week gives the same note. The week starts on Sunday, in a German vault (`language`) and with a token of the ISO week in the format on Monday ([rules](vault-config-schema.md#daily-weekly-and-monthly)). |
| `nixe monthly [--append <text>]` | The same for this month, from the section `monthly` (default format `YYYY-MM`). |

Writes replace the note atomically (a temp file renamed into place) and refuse paths outside
the vault, including `..`, absolute paths and symlinks that lead out. A Nixe window that shows
the note picks the change up through its file watcher.

`<note>` is a vault-relative path (with or without `.md`) or a unique note name, resolved
like a `[[wikilink]]`. A missing or ambiguous note is an error.

## Clip a web page

`nixe clip <url> [--tag <t>]… [--folder <dir>] [--title <t>] [--html <file>|-] [--json] [--open] [--vault <dir>]`
saves a web page as a link note ([links.md](links.md)) and prints the absolute path of the note.
It needs no index.

- Without `--html` the page is fetched (20 seconds, at most 5 MiB). `--html <file>` or `--html -`
  (stdin) uses the HTML you already have, for example a page a browser rendered, and fetches
  nothing. A page that is not UTF-8 is read as ISO-8859-1/windows-1252 when it says so or when
  it is not valid UTF-8; other charsets lose their non-ASCII characters.
- The title is `--title`, else `og:title`, else `<title>`, else the host of the URL. The note
  keeps `description` (`og:description`, else the meta description), `image` (`og:image`) and
  `site` (`og:site_name`, else the host). `url` is the canonical URL of the page when it names an
  absolute `http(s)` one, else the given URL.
- `## Archive` holds the reader text (Readability) as Markdown. A page without readable content
  is saved without `## Archive`; the command warns on stderr and still exits `0`.
- The folder is `--folder` (vault-relative, created if missing), else `Links/`. It must stay
  inside the vault. A note of the same name is never replaced: ` 2`, ` 3`, … is appended.
- `--tag` repeats; a leading `#` is dropped. `--open` opens the note in the viewer.
- `--json` prints `{"path": "/vault/Links/Title.md", "created": true}`.

Exit `1` for an address that is not `http(s)`, a page that cannot be fetched or a folder outside
the vault; `2` for wrong arguments.

## Export links as a bookmark file

`nixe export-links [--out <file>] [--folder <collection>] [--vault <dir>]` writes the `type: link`
notes of the links folder as Netscape bookmark HTML, which Chrome, Edge, Brave and Firefox import
([links.md](links.md), section Export). Without `--out` it writes to stdout. `--folder` limits
the file to one collection and its sub collections. The last line on stderr says how many links and
folders were written and how many notes were left out because they have no `http(s)` `url`.

## Import bookmarks, Pocket, Raindrop, Linkwarden, Wallabag and Omnivore exports

`nixe import-links <file> [--folder <dir>] [--fetch] [--json] [--vault <dir>]` turns an export
into link notes ([links.md](links.md)) and prints `created N, skipped N, failed N`.

- **Formats**, found from the content: Netscape bookmark HTML (the export of Chrome, Firefox,
  Edge and Safari), a Pocket CSV (`title,url,time_added,tags,status`), the older Pocket HTML, the Raindrop CSV
  (`id,title,note,excerpt,url,folder,tags,created,…`) the Linkwarden JSON backup, the Wallabag JSON export (an array of entries) and the Omnivore ZIP export
  (`metadata_*.json`, `content/<slug>.html`, `highlights/<slug>.md`). Any other ZIP is refused with a message naming the formats.
- Bookmark folders become subfolders of the links folder (`--folder`, else the role `links`,
  else `Links/`). `ADD_DATE` / `time_added` becomes `saved`, `TAGS` / `tags` become tags. A Raindrop `folder` is the subfolder, `excerpt` the description,
  `note` the text under `## Notes` and `created` the `saved` date. A Linkwarden collection with a
  parent becomes a nested subfolder; `description` and `createdAt` carry over. A Wallabag entry
  keeps its `content` (HTML) as the reader text under `## Archive`, so no page is fetched, also
  with `--fetch`; `is_archived` is `status: read`, `is_starred` `pinned: true`, `created_at` the
  `saved` date and the `label` of each tag a tag. Annotations are not imported. An Omnivore entry (`url`, `title`, `description`, `labels`,
  `savedAt`, `state`, `slug`) keeps `content/<slug>.html` as the reader text (nothing is fetched,
  also with `--fetch`) and the text under `## Notes` of `highlights/<slug>.md` as its `## Notes`;
  `state: Archived` is `status: read`. The highlights themselves are not imported. The ZIP is
  only read: entry names are never used as paths. A Pocket
  item in the archive (`status` `archive`, or below `Read Archive`) is `status: read`, every other
  note `unread`.
- Without `--fetch` no page is downloaded: the title comes from the export (the host when it has
  none) and the note has no `## Archive`. With `--fetch` every page goes through `nixe clip`
  (reader text and the `links.archive` copies); a page that cannot be fetched is saved from the
  export and reported as a warning on stderr.
- A URL that a link note holds already, and an address that is not `http(s)` (`javascript:`,
  `place:`), is skipped. Exit `1` when a bookmark could not be written.

## Export

`nixe export <note> --format html|pdf [--out <file>] [--dark|--light] [--page-size <size>]` does what
the commands "Export as HTML", "Export as PDF" and "Print" do in the app (see
[export.md](export.md)). The rendering lives in the app, so the command resolves the note like a
`[[wikilink]]`, checks the arguments (exit `2` when wrong, `1` for an unknown note) and then starts
the app for the export.

- `--format html` writes one self-contained file to `--out` (default: `<note name>.html` in the
  current directory) and prints its path. No window shows; the command ends when the file is written,
  so a script can use the file at once. A failed export exits `1` with the error on stderr. This is
  the same when Nixe is already running: the command exports in its own process.
- `--format pdf --out <file>` writes the PDF without a dialog and without a window and prints its
  path, like HTML: the command ends when the file is written, a failed export exits `1` with the
  error on stderr, and it exports in its own process when Nixe is already running. On Linux it needs
  a display (`xvfb-run`). See [export.md](export.md#pdf-without-the-print-dialog).
- `--format pdf` without `--out` opens the note with the print dialog, where "Save as PDF" writes
  the file. When Nixe is already running, its window opens that dialog and the command returns at
  once.
- `--dark` / `--light` and `--page-size A3|A4|A5|Letter|Legal` override the export settings.

### Export a folder as PDFs

`nixe export <folder> --format pdf --out <dir> [--include <glob>]... [--exclude <dir>]... [--vault <dir>]`
writes one PDF per note, see [export.md](export.md#folder-as-pdfs). It takes `--dark` / `--light` and
`--page-size` like a note. The written paths go to stdout, the progress to stderr, and the exit code is
`1` when any note failed. Like a note it runs in its own process, so it works with Nixe running or not.
Without `--vault` the vault is the one that contains the folder. An argument that names a directory is
exported as a folder when `--format pdf` and `--out` are given; name a note of the same name with its
extension (`Projects.md`).

### Export a folder as a site

`nixe export <folder> --site <out> [--exclude <dir>]... [--vault <dir>]` writes a folder as a static
website, see [export.md](export.md#folder-as-a-static-site). It needs no window and no running app,
and prints the number of pages, files, notes left out and stale files of the last export removed.
`--site` cannot be combined with `--format` or `--out`.

## Options

- `--vault <dir>`: the vault. Without it, the vault that contains the current directory (the
  topmost parent holding `.obsidian/`, else the current directory itself).
- `--vault <dir>` more than once, or `--workspace <name>` (a workspace saved in the app, see
  [workspaces.md](workspaces.md)): `search`, `notes` and `tags` then cover all the folders. The
  root of a result is its folder name (`notes`, `notes (2)` for equal names; in a workspace the
  name of the root). Text output prefixes it (`wiki:Page.md`), JSON adds `"root"` (and, for
  `search`, `"rootPath"`). `search` takes `root:<name>` (`root:"two words"`) to keep one root.
  `tags` adds the counts up. The other commands work on one vault and refuse several.
  `--workspace` and `--vault` cannot be combined.
- `--json`: machine-readable output.

Before answering, the index (the one the app uses, below the app data directory) is brought up
to date with an incremental scan, so the answer reflects the files on disk. On an indexed
2000-note vault a subcommand answers in under 300 ms.

Exit codes: `0` ok, `1` the query failed (unknown note, unreadable vault) or `check` found broken links, `2` wrong arguments.

On Windows a release build is a GUI program and has no console of its own, so the output of a
subcommand only shows when it is redirected or piped.

## Piped content

`<command> | nixe -` shows the piped text; a running Nixe opens it. The text is kept in
`nixe-stdin/stdin.md` in the cache directory of the app, readable only by you (directory 0700 and
file 0600 on Unix; on Windows it inherits the access rights of your profile):

| OS | Cache directory |
|---|---|
| Linux | `$XDG_CACHE_HOME/dev.nixe.app`, else `~/.cache/dev.nixe.app` |
| macOS | `~/Library/Caches/dev.nixe.app` |
| Windows | `%LOCALAPPDATA%\dev.nixe.app` |

Nixe removes it when it quits. After a crash or a kill it stays until the next start. A symlink
in place of the file is replaced, not followed.

## JSON shapes

`line` is 1-based. `null` marks a part a link does not have.

### `search`

```json
[
  {
    "path": "Frontmatter.md",
    "title": "Frontmatter",
    "snippets": [{ "line": 17, "text": "Body with #body-tag." }]
  }
]
```

### `backlinks`

```json
[
  {
    "source": "Index.md",
    "heading": "Second heading",
    "block": null,
    "alias": null,
    "kind": "link",
    "line": 4,
    "context": "- [[Note#Second heading]] scrolls to the heading"
  }
]
```

`kind` is `link`, `embed` or `markdown`.

### `links`

```json
[
  {
    "target": "Deep",
    "heading": null,
    "block": null,
    "alias": null,
    "kind": "link",
    "resolved": "folder/Deep.md",
    "line": 7
  }
]
```

`resolved` is `null` when the target is missing or ambiguous.

### `tags`

```json
[{ "tag": "body-tag", "count": 1 }]
```

### `notes`

```json
[{ "path": "folder/Deep.md", "title": "Deep", "aliases": [] }]
```

### `tasks`

```json
[
  {
    "path": "folder/Plan.md",
    "title": "Plan",
    "line": 9,
    "text": "Call back #urgent",
    "done": false,
    "heading": "Later",
    "source": "- [ ] Call back #urgent"
  }
]
```

`heading` is the nearest heading above the task, `null` before the first one; `source` is the line as
it is in the note.

### `props`

```json
[
  { "key": "number", "type": "number", "value": 42 },
  { "key": "list", "type": "list", "value": ["one", "two"] }
]
```

`type` is the property type of the index (`text`, `number`, `checkbox`, `date` or
`list`); `value` is the typed JSON value.

### `bases`

```json
[
  {
    "path": "Notes.base",
    "views": [{ "name": "All notes", "type": "table" }],
    "error": null
  }
]
```

`name` is `null` for a view without a name. A broken base has its message in `error` and no views.

### `base`

```json
{
  "base": "Notes.base",
  "view": "By publication",
  "columns": [
    { "id": "file.name", "label": "file.name" },
    { "id": "note.count", "label": "Count" }
  ],
  "total": 1,
  "rows": [{ "path": "Meta.md", "cells": ["Meta", 3] }],
  "grouping": { "label": "published", "groups": [{ "value": true, "rows": 1 }] },
  "summaries": [null, { "name": "Sum", "value": 3 }],
  "unsupported": []
}
```

`view` is `null` for a view without a name, `total` the number of rows. A cell (and the `value` of a
group) is the plain JSON value, `null` without one; a link is
`{"text": "…", "path": "…", "url": null}` and a formula that fails `{"error": "<message>"}`.
`grouping` is `null` without `groupBy`; the rows of its groups follow each other in `rows`.
`summaries` is `null` when no column has a [summary](bases.md#summaries), else one entry per column:
`null` or `{"name": "…", "value": …}` over all rows of the view, the value written like a cell.

### `eval`

```json
{
  "cases": [
    { "query": "vault index", "expected": "Index.md", "rank": 1 },
    { "query": "bookmark to read later", "expected": "Links/Unread Page.md", "rank": null }
  ],
  "total": 2,
  "top5": { "hits": 1, "rate": 0.5 },
  "top10": { "hits": 1, "rate": 0.5 }
}
```

`rank` is 1-based, `null` when the note is not found; `rate` is `hits / total`, from 0 to 1.

`nixe mcp` serves the same queries to agents over MCP: see [mcp.md](mcp.md).
