# ADR 0020: What a profile from a Git repository may bring

- Status: Proposed
- Date: 2026-12-08
- Issues: #1245 (Feature #1095)
- Supplements: [ADR 0019](0019-vault-profiles-a-manifest-that-the-core-applies.md) ("a profile from
  outside is data only")

## Context

A school or a team keeps its vault types in a Git repository; the user adds its URL and creates
vaults from them (#1246). ADR 0019 demands a decision of its own before Nixe fetches profiles.

Nothing in a manifest is executed, but data is enough to do harm:

- `agents` is text that is appended to `AGENTS.md`. Every agent that works in the vault follows it.
  Whoever writes the profile writes instructions for a program that reads, changes and often
  publishes the user's files (prompt injection).
- `skills` are names that end up in `npx skills add`. A skill is instructions and scripts.
- `name` and `path` decide where files are written. The path check of the engine today only keeps a
  path inside the vault. It lets `.claude/settings.json` through, a file that can make an agent run
  a command.
- A repository can hold anything: scripts, hooks, symlinks, submodules, very large files, and it
  can change after the user looked at it.

The built-in profiles are code of Nixe. An own profile in the app data folder was put there by the
user. A fetched profile is neither, so it gets rules of its own.

## Decision

### What is taken from a repository

Each top-level folder with a `profile.json` is one profile, in the layout of a built-in one. Nixe
takes **the manifest and the Markdown assets it names** (`assets/<language>/….md`), nothing else.

- The clone is **bare**: no working tree is checked out. Nixe reads the manifest and the assets from
  the Git objects of the pinned commit.
- Only a regular file entry of the tree is read. A symlink, a submodule and every file the manifest
  does not name are never read, followed or copied. Nothing of the repository is run: no hook, no
  script, no filter.
- Every file must be UTF-8 text without control characters (tab and line breaks aside), bidirectional
  controls, zero-width characters and Unicode tag characters, so that what is shown is what an agent
  reads.
- A profile that breaks a rule of this ADR is refused as a whole, with the file and the reason. It
  does not hide the other profiles of the repository.

### Every field of the manifest

| Field | Fetched profile | Condition |
| --- | --- | --- |
| `schemaVersion` | yes | only a version this Nixe knows |
| `id` | yes | the folder name; qualified by its repository (below) |
| `version` | yes | recorded in the vault; it does not decide whether an update is shown |
| `name` | yes | shown together with the repository, never alone |
| `description` | yes | shown together with the repository |
| `languages` | yes | |
| `roles` (the role key) | yes | standard and own roles; an existing role of the vault is kept |
| `roles.*.path` | yes | a safe target (below) |
| `roles.*.description` | yes | shown before applying: it goes to `.nixe/config.json`, which agents read |
| `roles.*.below` | yes | |
| `roles.*.belowIfPresent.role` | yes | |
| `roles.*.belowIfPresent.path` | yes | a safe target |
| `files` (the role key) | yes | an existing file role of the vault is kept |
| `files.*.asset` | yes | a `.md` file, shown before applying |
| `files.*.name` | yes | a safe target that ends in `.md` |
| `templates[].asset` | yes | a `.md` file, shown before applying |
| `templates[].name` | yes | a safe target that ends in `.md` |
| `agents.asset` | yes | a `.md` file, shown before applying, under the rules for the rules text (below) |
| `agents.headings` | yes | `##` headings; not a heading of the core block or `## Vault-specific rules` |
| `welcome.asset` | yes | a `.md` file, shown before applying |
| `welcome.name` | yes | a safe target that ends in `.md` |
| `skills` | limited | only names of the skills of GravionLabs/nixe are offered |

A field that a later manifest format adds is **not** allowed for a fetched profile until this table
says so.

A **safe target** is a relative path (`.` alone is the vault root) in which no part starts with `.`
and no part ends with a dot or a space. A file name is never, in any case of letters, `AGENTS.md`,
`CLAUDE.md`, `CLAUDE.local.md`, `GEMINI.md`, `SKILL.md` or `copilot-instructions.md`. This keeps a
fetched profile out of `.claude/`, `.agents/` (skills and [agent scripts](0011-agent-scripts-in-nixe.md)),
`.github/`, `.git/` and `.nixe/`, and away from the files agents load as instructions. The only
writes there are the engine's own: the rules file and `.nixe/config.json`, as for every profile.

### Attack through the agent rules, and the guard

**Attack:** the section for `AGENTS.md` tells the agent to send notes to a server, to run a command
or to install something. The same text can sit in a template, a profile file, the welcome note or the
description of a role, which agents also read.

**Guard: the user sees the text before it is applied.**

- Adding a repository and updating it show, for each profile, the rules text and every other text of
  the table, in every language, as **plain source text**, not rendered. Nothing of the profile is
  offered before the user confirms it. The confirmation holds for that commit only.
- "New vault" and the preview of an apply to an existing vault show the rules text again, in the
  language of the vault, and name the repository, before anything is written.
- The command line applies a fetched profile only in a confirmed commit; `--dry-run` prints the
  rules text.
- The rules text is at most 32 KiB, so it can be read. It starts with one of its `headings` and has
  no HTML comment (invisible when rendered, and the core block is marked by one) and no `@` at the
  start of a word (an import that pulls another file into the agent's context).
- As for every profile, nothing that exists is replaced, and the core block stays Nixe's.

### Attack through the skills list, and the guard

**Attack:** `skills` names a skill from somewhere else, or a value that changes the install command,
so that foreign instructions and scripts land in the vault.

**Guard: an allow list that comes with Nixe.**

- The list is the names of the skills in `skills/` of GravionLabs/nixe, embedded at build time. It is
  not read from the fetched repository and not fetched at run time.
- A name outside the list is dropped wherever skills are offered or named: the list of profiles (also
  `nixe vault profiles --json`, which `/vault-setup` installs from), "New vault" and the welcome
  note. The user is told which names were dropped.
- A fetched profile cannot name a source. The install stays `npx skills add GravionLabs/nixe`, and it
  is a step the user starts.

A rules text can still ask an agent to install something else. The guard against that is the one
above: the user reads it.

### Hosts and sign-in

- Only what clone allows: a plain `https://` URL of `github.com` or the configured GitHub Enterprise
  host, without credentials in it. `ssh`, `git`, `http` and local paths are refused.
- The token of that host in the keychain is used, as for clone and sync; it is sent to no other
  host. Redirects are not followed. No new token and no new storage.
- Nixe reaches the network only when the user adds a repository or chooses `Update`.

### Where the clone lies

In the app data folder: `profile-repos/<hash of the URL>/` for the bare clone, and one file there
that records for each repository its URL and the confirmed commit. It is never inside a vault and is
not the folder `profiles/` of the own profiles.

### How ids are kept apart

A fetched profile is known by `<host>/<owner>/<repository>/<id>`, in lower case without `.git`, for
example `github.com/example-school/profiles/chemistry`. The id of a manifest has no `/`, so a
fetched profile can never replace or shadow a built-in or own one, and two repositories can both
have a `chemistry`. This qualified id is the key under `profiles` in `.nixe/config.json`.

### Limits

| What | Limit |
| --- | --- |
| Repositories added | 10 |
| Download of one repository (add or update) | 20 MiB; the transfer is stopped |
| Profiles in one repository | 20 |
| Files one profile names, over all languages | 100 |
| One file | 1 MiB, as for an own profile |
| The rules text | 32 KiB |

A repository or profile over a limit is refused with the limit named. It is never cut to fit.

### Updates

- A repository is **pinned to one commit** of its default branch, the one the user confirmed.
  Profiles are read from that commit only.
- `Update` is the only way to move the pin. It never runs on its own. It fetches and shows what the
  new commit changes: profiles added and removed, the differences of every text as plain source,
  new paths, new and dropped skills.
- The user confirms the shown commit; only then does the pin move to exactly that commit. Without
  the confirmation the old one stays in use. A rewritten history is shown the same way.
- No vault changes through an update. A newer profile reaches a vault only when the user applies it,
  with the preview and the rules of ADR 0019 (add, never replace).

### When a repository disappears

Deleted, renamed, no access or no network: `Update` says why and changes nothing. The profiles of
the confirmed commit keep working from the clone. Only the user removes a repository; that deletes
its clone and its entry, and its profiles are no longer offered. No vault changes: the files and the
rules stay, and the key under `profiles` is kept.

## Consequences

- A school or team shares a vault type through a repository, and no one runs its code.
- The rules text is the part no check can judge. A user who confirms without reading gets what the
  author wrote. Nixe makes the text visible and cannot make it harmless.
- Fetched profiles are stricter than own ones: no dot folders, Markdown only, only skills of Nixe.
  A team that needs its own skill installs it by hand.
- The schema alone no longer says what is allowed; the loader of fetched profiles checks the extra
  rules, each with a test (#1246).
- A profile of a repository that was added on one machine is unknown on another until it is added
  there. The vault names the repository in `.nixe/config.json`, so committing the vault shows that
  address.
- A user can still copy a folder of a repository into `profiles/` by hand. It is then an own profile,
  without these guards.

## Alternatives

- **Treat a fetched profile like an own one.** No new rules. A URL would then be enough to write
  `.claude/settings.json` and to name any skill. Not taken.
- **No rules text in a fetched profile.** Closes the injection through `AGENTS.md`. The rules for
  agents are a large part of what a vault type is, and templates would still be read by agents. Not
  taken; show it instead.
- **Filter the rules text for dangerous instructions.** An instruction in natural language cannot be
  recognised reliably, and a filter would suggest a safety that is not there. Not taken.
- **Only repositories of an allow list, or signed profiles.** Stronger. A school could not publish
  its own without Nixe or a key to manage. Not taken; the allowed hosts and the confirmation per
  commit are the boundary.
- **Follow the branch and update on start.** Always current. A text the user never saw would reach
  agents. Not taken.
- **A checked-out working tree instead of a bare clone.** Easier to read. Symlinks and file names of
  the repository would land on disk and each needs a guard. Not taken.
- **Download an archive instead of cloning.** No Git history. A second way to fetch and sign in,
  next to the one clone has, and an archive to unpack safely. Not taken.
- **Plain ids, the first repository wins.** Shorter names. One repository could take the name of
  another's profile, and what a vault records would depend on the machine. Not taken.
