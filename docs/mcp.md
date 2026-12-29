# MCP server

`nixe mcp` runs a read-only [Model Context Protocol](https://modelcontextprotocol.io) server
over stdio. An agent asks the vault index (the one the app and the [command line](cli.md) use)
instead of scanning files. Before each call the index is brought up to date with an incremental
scan, so answers reflect the files on disk. The server never writes to the vault, unless you start it
with `--allow-clip` (see [Saving links](#saving-links)) or `--allow-write` (see
[Writing notes](#writing-notes)); with `--review-branch` the writes become commits on a review
branch instead (see [Review before it lands](#review-before-it-lands)).

Protocol revision `2026-07-28`, served with the official Rust SDK `rmcp` 3.10 (both checked
against the current specification and crates.io when this was built; the SDK negotiates older
revisions with older clients).

## Claude Code

Add this to the `.mcp.json` at the root of the project (or the vault):

```json
{
  "mcpServers": {
    "nixe": {
      "command": "nixe",
      "args": ["mcp", "--vault", "."]
    }
  }
}
```

`nixe` must be on the `PATH` (the app installs the command; see [cli.md](cli.md)). Without
`--vault` the vault is the one containing the working directory. Or register it once:

```sh
claude mcp add nixe -- nixe mcp --vault /path/to/vault
```

To point agents at it from a vault, put a line like this in the vault's `CLAUDE.md`:

```markdown
Query the vault with the `nixe` MCP server (see docs/mcp.md) before reading many files.
```

## Several folders

`nixe mcp --vault a --vault b` (or `--workspace <name>` for a saved [workspace](workspaces.md))
serves several roots. `search` then covers all of them; each hit has `root` and `rootPath`, and
`root:name` in the query, or the argument `roots: ["name"]`, narrows it. `tags` adds up the counts
and `notes_by_property` lists all roots (each row with its `root`); `backlinks`, `outgoing_links`,
`read_note`, `resolve_link`, `tasks`, `bases` and `base_rows` need the argument `root` as soon as there
are several. With one vault nothing changes.

## Tools

All tools are read-only (`readOnlyHint`), except `clip_link`, which exists only with `--allow-clip`,
`create_note`, `append_note` and `set_property`, which exist only with `--allow-write`. Results are JSON text with the shapes of
[`--json` in cli.md](cli.md#json-shapes).

| Tool | Arguments | Returns |
|---|---|---|
| `search` | `query` | Notes matching, best first, with matching lines (as `nixe search`). The query takes the [same syntax](cli.md#query-syntax): `OR`, parentheses that group, a leading `-` to exclude, `file:`, `tag:`, `path:`, `line:(a b)`, `section:(a b)`, `task:(a b)`, `task-todo:`, `task-done:`, `"a phrase"`, `/regular expression/`, `[property]` and `[property:value]`. An invalid expression is an error with the reason. Also finds highlights by quote or comment: the hit has `highlight` (`id`, `kind`, `root`, `path` of the source) and the highlight file as `path`; `read_note` of that path returns quote, comment and source ([highlights.md](highlights.md#index-and-search-828)). |
| `backlinks` | `note` | Links pointing to the note. |
| `outgoing_links` | `note` | Links, embeds and Markdown links in the note with resolved targets. |
| `tags` | none | Every tag with its note count. |
| `notes_by_property` | `key`, optional `value` | `[{path, title, value}]`: notes having the frontmatter property, optionally equal to (or, for a list, containing) `value`; case-insensitive. |
| `read_note` | `note` | `{path, content}`: the Markdown text. |
| `resolve_link` | `target` | `{path}`: the note a wikilink target names, or `null`. |
| `tasks` | optional `text`, `path`, `tags` (a list), `done`, `root` | `[{path, title, line, text, done, heading, source}]`, as `nixe tasks --json`: without arguments all open tasks. `text` is a part of the task text, `path` a folder or path prefix, `tags` must all match (on the line or in the frontmatter), `done: true` adds the done tasks. Notes in the template folder are left out. |
| `bases` | optional `root` | `[{path, views: [{name, type}], error}]`, as [`nixe bases --json`](cli.md#bases): every [base](bases.md) with its views; a broken one has its `error`. |
| `base_rows` | `base`, optional `view`, `limit`, `root` | The rows of one view in the shape of [`nixe base --json`](cli.md#bases), capped (see [Rows of a base](#rows-of-a-base)). |

`note` is a vault-relative path (with or without `.md`) or a unique note name. Every path in
an argument or a result is vault-relative. An absolute path, a path containing `..` or a note
whose file lies outside the vault (a symlink) is refused with an error result.

## Rows of a base

`base` and `view` are resolved as for [`nixe base`](cli.md#bases); without `view` it is the view the
app starts with. Formulas, filter errors, `this`, the language of the vault and `unsupported` are as
there, and so are the messages for a path outside the vault, an unknown base or view and invalid
YAML. So that a large base does not fill the context of the agent, the answer is capped (`nixe base`
is not):

- **Rows**: at most 50; `limit` takes 1 to 200, another number is an error. `total` is the number of
  rows of the view. There is no paging: a view with a filter or `limit` gives fewer rows,
  `nixe base --json` all of them.
- **Groups**: when rows are cut, `rows` of a group counts the returned rows only, and the groups
  behind the last returned row are left out.
- **Summaries**: `summaries` is over all `total` rows of the view, not only the returned ones.
- **Values** of a cell, group or summary are cut at 200 characters: a longer text (also the source of [HTML](bases.md#html)), the `text` and `url` of a
  link and the message of a failed formula end in `…`; a list keeps its first items that fit (joined
  with `, `) and ends with the item `…`; a longer mapping of the frontmatter becomes its cut JSON
  text. A `path` is never cut.

## Saving links

`nixe mcp --allow-clip` adds one write tool, `clip_link`, so an agent can save a web page as a
[link note](links.md). Without the flag the tool is not listed and cannot be called: the server
stays read-only.

| Tool | Arguments | Returns |
|---|---|---|
| `clip_link` | `url`, optional `title`, `tags`, `folder`, `vault` | `{path, created}`: the vault-relative path of the note. |

The guarantee: `clip_link` only **creates** new notes, and only inside the links folder (the
role `links` of `.nixe/config.json`, else `Links/`).

- A `folder` must be the links folder or a folder below it; any other folder is refused like a path
  outside the vault. Without `folder` the links folder is used.
- A note is never changed or overwritten. A URL that a link note holds already returns that
  note's path with `created: false`; a new note whose name is taken gets ` 2`, ` 3`, … in its name.
- The index is updated after the write, so the next `search` finds the note.
- `vault` names the vault when the server covers several (as `root` does for the other tools).
  The tool is not available on mobile.
- `clip_link` fetches the page from the network, from [public addresses only](links.md#which-addresses-are-fetched). When the vault's `links.archive` asks for it, the
  archive files go to `.archive` inside the links folder, next to the note.

## Writing notes

`nixe mcp --allow-write` adds the write tools `create_note`, `append_note` and `set_property`, so
an agent files a note, adds to one or sets a property through the vault's own rules instead of writing the file itself. Without the
flag the tools are not listed and a call to one fails as an unknown tool: the server stays
read-only. The flag combines with `--allow-clip`.

```json
{
  "mcpServers": {
    "nixe": {
      "command": "nixe",
      "args": ["mcp", "--vault", ".", "--allow-write"]
    }
  }
}
```

| Tool | Arguments | Returns |
|---|---|---|
| `create_note` | `title`, optional `folder`, `template`, `content`, `vault` | `{path, created: true}`: the vault-relative path of the new note. |
| `append_note` | `text`, `note` or `daily: true`, optional `vault` | `{path, created}`: the note written to; `created` is `true` only when this call created the daily note. |
| `set_property` | `note`, `key`, `value`, optional `vault` | `{path, key, value}`: one frontmatter property of an existing note was set. |

### `create_note`

- **Folder**: `folder` (vault-relative), else the new-note folder (as `nixe new`), else the vault
  root. A missing folder is created.
- **Template**: a name or vault-relative path of a note in the template folder (the role
  `templates` of `.nixe/config.json`); `{{title}}`, `{{date}}`
  and `{{time}}` are expanded. A template outside that folder, or a missing one, is an error.
  `content` follows the template text on its own line(s); without `template` the note holds
  `content` (or is empty).
- **Name**: the title is the file name, with the rules of `nixe new` (no separators or
  `\/:*?"<>|#^[]`).

### `append_note`

- **Target**: exactly one of `note` and `daily: true`; both, or neither, is an error. `text` must
  not be empty.
- **`note`**: an **existing** note, as a vault-relative path (with or without `.md`) or a unique
  note name, resolved like the read tools. A missing or an ambiguous name is an error; an agent
  creates notes with `create_note`, so unlike `nixe append` nothing is created.
- **`daily: true`**: today's daily note of the vault (folder, date format and template as for
  [`nixe daily`](cli.md)). A missing one is created from its template first, as
  `nixe daily --append` does; here a template outside the vault is refused.
- **Text**: it goes on its own line(s) at the end (a line break is added before and after it where
  there is none). The rest of the note stays byte for byte.
- **No lost changes**: the note is replaced only while it still holds the text that was read. When
  it changed in between, the tool returns an error and writes nothing.

### `set_property`

- **Target**: an **existing** note, resolved like the read tools. A missing or an ambiguous name is
  an error.
- **Key**: a top-level frontmatter key; not empty, without `:` or a line break, not starting with a
  space.
- **Value**: a string (quoted when YAML needs it), a number, a boolean or a list of strings (written
  as a block list, `[]` when empty). Anything else, also `null` and objects, is an error.
- **Only that one entry changes**: the `key:` entry (with its continuation lines, such as a block
  list) is replaced, else `key: value` is added as the last line of the frontmatter; a note without
  frontmatter gets a block at the top. Other keys, their order, comments, quoting, line endings and
  the body stay byte for byte. As in the properties panel, a quoted text stays quoted, a comment
  behind the value stays, and a block list keeps the lines of the items that stay.
- **Errors, nothing written**: frontmatter that is not valid YAML or not a mapping, a key that
  appears twice, and a change that cannot be made without losing a comment or changing another
  property (for example a `{a: 1}` frontmatter, or an anchor other keys refer to).
- **No lost changes**: as for `append_note`.
- Removing or renaming a property and nested keys are not offered.

The guarantees, shared by every write tool:

- **Never overwrites content.** When the note exists, `create_note` returns an error naming its
  vault-relative path and writes nothing. The file is created create-new, so a note that appears
  in between is not overwritten either. `append_note` only adds to the end,
  `set_property` only writes its one entry.
- **Never leaves the vault.** An absolute path, `..`, a drive letter or a symlinked folder that
  leads outside the vault is refused.
- **No dot folders.** Any path part that starts with `.` (`.git/`, `.nixe/`, `.obsidian/`,
  `.agents/`, `.claude/`, …) is refused, also through a symlink: an agent cannot write Git
  internals, vault configuration or agent scripts and settings that would later run with more
  rights.
- Only note files (`.md`), at most 5 MiB.
- **Index updated**: the index is rescanned after the write, so the next `search` finds the note.
- `vault` names the vault when the server covers several. The tools are not available on mobile.

## Review before it lands

`nixe mcp --allow-write --review-branch <name>` sends every write of `create_note`, `append_note`
and `set_property` to a review branch instead of the files of the vault. You accept or reject the
changes in the Review view of Nixe ([Reviewing changes of an agent](ai-review.md)).

```json
{
  "mcpServers": {
    "nixe": {
      "command": "nixe",
      "args": ["mcp", "--vault", ".", "--allow-write", "--review-branch", "inbox"]
    }
  }
}
```

- **Branch name**: `<name>` as given when it contains a `/` (`ai/inbox`), else `claude/<name>`
  (`inbox` becomes `claude/inbox`, the default review prefix). The command line cannot read the
  app setting *Review branch prefix*; with another prefix, pass the full name.
- **Refused at start**: without `--allow-write`, together with `--allow-clip` (`clip_link` writes
  archive files and stays a working-tree tool), an invalid branch name, the name of the checked-out
  branch, and a vault that is not a Git repository or has no commit yet. The server does not start
  (exit code 2 for a usage error, 1 otherwise).
- **No checkout, never the working branch**: the commit is written straight to the branch ref from
  the tree of its tip plus the changed note. The files of the vault, the index of Git and the branch
  you work on stay as they are; `git status` shows nothing.
- **One commit per call**: the branch is created from `HEAD` on the first write, an existing branch
  is continued. Each successful call adds one commit `mcp: <tool> <vault-relative path>`, with the
  author of the Git config of the vault, else `Nixe MCP <nixe-mcp@localhost>`. A call that changes
  nothing (a property set to the value it has) adds no commit.
- **The branch tip is what the tools see**: the text `append_note` and `set_property` change, the
  note a name resolves to, the "note exists" check of `create_note` and the templates come from the
  branch tip. A note created on the branch can be appended to; the read tools (`search`,
  `read_note`, …) keep reading the files of the vault and do not see it.
- **No lost commits**: the branch is moved only when it still points to the tip the call read.
  When another writer moved it in between, the call fails with "the branch moved; retry" and
  nothing is committed.
- **The same guard**: the rules of the write tools apply; a path is checked as a path in the tree
  (no `..`, no absolute path, no part starting with `.`), since the symlinks of the working tree do
  not apply to a branch.
- **Results**: they carry `branch` (the full name) and a `message` that the change waits for review
  in Nixe. The index is not rescanned.
- **No push**: the branch stays local. Nixe lists it in the Review view as a local branch ahead of
  `HEAD`.
- **Several roots**: the branch belongs to the first root (the one with the Git sync); a write to
  another root is refused.
