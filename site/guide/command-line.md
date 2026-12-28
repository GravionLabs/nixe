# Command line and MCP

The `nixe` command asks your vault from a terminal: search, links, tags, tasks, a new note. Scripts use it, and so can AI agents, either through the command or through the MCP server for agents.

<Screenshot src="terminal-dark.png" light="terminal-light.png" alt="The terminal panel below the note Ideas, with the output of ls and of nixe tasks: four open tasks, each with its note and line" caption="nixe tasks in the terminal of Nixe (demo vault)." />

## Install the command

| System | How |
|---|---|
| macOS | Choose *Nixe → Install Command Line Tool…* in the menu |
| Linux | The `.deb` and `.rpm` packages install `nixe` with the app |
| Windows | `nixe.exe` is in the folder Nixe was installed to. Add that folder to your `PATH` |

Check it:

```bash
nixe version
```

The [terminal](./terminal) of Nixe opens in your vault, so `nixe` works there at once. In any other terminal, go to the vault folder first or add `--vault ~/Notes`.

On Windows the output only shows when you pipe or redirect it, for example `nixe tags | more`.

## Ask the vault

| Command | Prints |
|---|---|
| `nixe search <query>` | Notes that match, best first, with up to 3 matching lines |
| `nixe backlinks <note>` | The notes that link to this one |
| `nixe links <note>` | The links inside this note and where they lead |
| `nixe tags` | Every tag and how many notes use it, most used first |
| `nixe notes --tag <tag> --path <folder>` | The notes with a tag, below a folder |
| `nixe tasks [text]` | The open [tasks](./tasks) |
| `nixe props <note>` | The properties of a note |
| `nixe bases` | Every [base](./bases) and its views |
| `nixe base <file> --view <name>` | The rows of one view of a base, separated by tabs |

```bash
nixe search sourdough                 # words match as the start of a word
nixe search '"weekly review"'         # an exact phrase
nixe search 'tag:#recipe path:Resources/'
nixe search 'tea OR coffee -decaf'     # either one, without the other
nixe backlinks Ideas                  # a note name, or a path like Projects/Nixe.md
nixe links "Projects/Nixe.md"
nixe tags
nixe notes --tag project --path Projects/
nixe tasks --tag waiting --done       # also the done ones
nixe props Ideas
nixe bases
nixe base Books --view "By author"  # without --view: the view the tab starts with
```

A `<note>` is a path in the vault, with or without `.md`, or a note name that only one note has.

Add `--json` to any of them for output a script can read:

```bash
nixe tasks --json | jq -r '.[] | "\(.path):\(.line) \(.text)"'
```

## Write to the vault

| Command | Does |
|---|---|
| `nixe new <title>` | Creates an empty note in the folder of new notes. Never replaces one |
| `nixe append <note> [text]` | Adds the text at the end. Creates the note when it is missing |
| `nixe append --inbox [text]` | Adds the text to `Inbox.md` in the inbox |
| `nixe daily` | Opens today's daily note; `--append <text>` adds to it instead |
| `nixe weekly` | Opens the note of this week and creates it when it is missing; `--append <text>` adds to it instead |
| `nixe monthly` | The same for the note of this month |
| `nixe clip <url>` | Saves a web page as a [link note](./web-links) |

```bash
nixe new "Trip to Rome" --folder Projects --open
nixe append Ideas "A graph of the recipes"
echo "Call the bakery" | nixe append --inbox
nixe daily --append "- [ ] Water the plants"
nixe weekly --append "- Finished the recipes"
nixe clip https://example.com/article --tag reading
```

Folder, name and template of the notes of a week and a month are the sections `weekly` and `monthly` of the [vault configuration](./vault-config).

The command prints the path of the note. A Nixe window that shows the note picks up the change.

## Export, check and set up

| Command | Does |
|---|---|
| `nixe export <note> --format html` | Writes the note as one HTML file |
| `nixe export <note> --format pdf --out <file>` | Writes a PDF, without a dialog |
| `nixe export <folder> --format pdf --out <dir>` | One PDF per note of the folder |
| `nixe export <folder> --site <dir>` | The folder as a small website |
| `nixe check` | The vault health report: broken links, orphan notes and more. `--links` also tests the web links |
| `nixe eval <set.json>` | How often the search finds the note you expect, over a set of your own queries (a JSON file) |
| `nixe vault profiles` | The [vault profiles](./own-profiles) there are |
| `nixe vault setup <profile>` | Sets up a vault from a profile. `--dry-run` only shows what it would do |
| `nixe version` | The version of Nixe |

```bash
nixe export Ideas --format pdf --out ~/Desktop/Ideas.pdf --page-size A4
nixe export Projects --site ~/site
nixe check --exclude Templates      # exits with 1 when a link is broken
nixe vault setup para --language en --vault ~/Notes --dry-run
```

`nixe check` fails on a broken link, so it fits into a Git hook. See [Export](./export) for what the export makes.

## Several folders at once

`search`, `notes` and `tags` can cover more than one folder: give `--vault` more than once, or the name of a [workspace](./vault-config#several-folders-in-one-window) you saved in the app.

```bash
nixe search onboarding --workspace Work
nixe search 'onboarding root:Wiki' --vault ~/Notes --vault ~/Wiki
```

## Let an agent use your vault (MCP)

`nixe mcp` is a server for AI agents that speak MCP (the Model Context Protocol), such as Claude Code. The agent asks the vault instead of reading file after file: faster, and it finds what your search finds.

1. [Install the command](#install-the-command).
2. Register the server once, in the vault folder:

   ```bash
   claude mcp add nixe -- nixe mcp --vault .
   ```

   Or put this file as `.mcp.json` into the vault, so every agent started there finds it:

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

3. Start the agent in the vault and ask, for example: *Which notes link to Ideas, and what are their open tasks?*

The agent can then search, read notes, follow links and backlinks, list tags and tasks, find notes by a property, and read the rows of a base.

### Read-only, unless you allow more

Without more options the server only reads. It never changes a file.

| Add to `args` | The agent may also |
|---|---|
| `"--allow-write"` | Create notes, add text to a note or to today's daily note, and set a property |
| `"--allow-clip"` | Save web pages as link notes in the links folder |

Even with `--allow-write` the agent cannot overwrite or delete a note, write outside the vault, or touch hidden folders such as `.git` or `.nixe`.

### Review before it lands

Add a review branch, and every write becomes a suggestion instead of a change to your files:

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

The changes wait on the branch `claude/inbox`. The status bar of Nixe says there is a suggestion to review; see [Review what an agent changed](./changes#review-what-an-agent-changed). The vault must be under Git.

## When something goes wrong

| What you see | What to do |
|---|---|
| `command not found: nixe` | [Install the command](#install-the-command), then open a new terminal |
| Nothing prints on Windows | Pipe the output: `nixe tags \| more` |
| "no such note, or the name is ambiguous" | Give the path, for example `Projects/Ideas.md` |
| The agent does not see the `nixe` tools | Start the agent in the folder with `.mcp.json`, or run `claude mcp list` |
| `--review-branch` refuses to start | The vault needs Git with at least one commit, and `--allow-write`; it does not go with `--allow-clip` |
