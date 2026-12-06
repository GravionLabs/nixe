# Vault skills in Nixe

The skills of a vault (`.agents/skills/*` and `.claude/skills/*`, installed by `npx skills`, see [skills/vault.md](skills/vault.md)) are listed by the core command `skills_list` (#1120). The **Skills** view shows them (#1121).

![The Skills view](../site/public/screenshots/skills-light.png)

## The Skills view

An entry of the activity bar (`id: "skills"` in `core/shell/views.ts`), opened by the command *Show skills*. It needs an open vault and does not exist on iOS (desktop only, like Scripts; `supported` of `SkillsService` is `scriptsSupported()`).

One row per skill:

- the call (`/vault-clip`), the description and the argument hint (`<URL> [--summary]`) when the skill has one
- the origin: the `source` of `skills-lock.json` (`GravionLabs/nixe`), or *Local*
- the message of a skill whose frontmatter cannot be used (`error`)
- *Run…* opens the run dialog of the skill ([Running a skill](#running-a-skill-1123)); only where the terminal exists (not on iOS)
- *Copy call* copies the reference to the skill in the syntax of the chosen agent (`/vault-clip ` for Claude, `$vault-clip ` for Codex), with a trailing space for the arguments
- *Examples* (only for a skill with an `EXAMPLES.md`) expands the row, see [Examples](#examples-1124)
- *Open* opens its `SKILL.md` in the editor (a tab of its own)

A filter field narrows the rows by name and description (case is ignored; `/` before the name is optional).

States: placeholders while the list is first read; without a skill a short text and, when the vault has a `skills-lock.json`, the button *Update vault skills* (the command of [`VaultSkillsService`](../src/app/core/workspace/vault-skills.service.ts)); a failed read says so and offers *Retry*.

## When the list is read

`SkillsService` (`src/app/core/skills/`, modelled on `ScriptsService`) reads the list when the view opens, when the open vault changes, and when the vault watcher reports a change under `.agents/skills/`, `.claude/skills/` or of `skills-lock.json` (`touchesSkills`, called from `AppEventsService`). A list read for a vault that is no longer open is dropped; of two reads in a row the later one wins.

## The agent for skills (#1122)

Skills are not Claude-only (ADR 0019). The setting **Agent for skills** (page *Vault*; `skillAgent` in the app settings, default `claude`) names the agent whose syntax *Copy call* uses. The choice lists the agents of the table; one whose program is not on the `PATH` is marked *not installed* but can still be chosen. A stored id the table does not know calls with `/`. The user picks an entry; no program or command template is ever typed.

The table is `SKILL_AGENTS` in `src-tauri/src/skills.rs` (data, like `terminal::PRESETS`; a new agent is a new entry). The command `skill_agents` returns it with `available` (the program found with `terminal::find_program` on the login `PATH`), and `skill_prompt(agent, name, args)` builds the prompt: the skill prefix, the name, a space and the trimmed arguments.

| id | Start with a prompt | Skill in the prompt | Source (checked) |
|---|---|---|---|
| `claude` | `claude <prompt>` | `/<name> <args>` | `claude --help` of Claude Code 2.1.337 (`claude [options] [prompt]`) |
| `copilot` | `copilot -i <prompt>` | `/<name> <args>` | `copilot --help` of GitHub Copilot CLI 1.0.121 (`-i, --interactive <prompt>`) |
| `opencode` | `opencode --prompt <prompt>` | `/<name> <args>` | `opencode --help` of OpenCode 1.18.3 (`--prompt`) |
| `codex` | `codex <prompt>` | `$<name> <args>` | OpenAI Codex CLI docs (`codex [PROMPT]`, skills called with `$`); **not** checked against an installed CLI (none was at hand for #1123) |

## Examples (#1124)

A skill may carry an `EXAMPLES.md` next to its `SKILL.md` ([skills/vault.md](skills/vault.md#arguments-and-examples)); `SkillInfo.examples` holds its path. A row with one has the button *Examples*; without the file there is no control. Expanding the row reads the file with `read_text_file` (lazily, never before) and renders it with the `MarkdownService`, the same sanitizing pipeline as a note: the `##` headings are the titles of the examples, no script of the vault runs.

`parseExamples(markdown, name)` (`core/skills/skill-examples.ts`, a pure function) splits the text at the fenced blocks that hold a call of this skill: a line `/<name>` followed by nothing or by white space and the arguments. Each such line gets two buttons:

- *Copy* puts the line on the clipboard in the syntax of the agent of the setting (`/vault setup` for Claude, `$vault setup` for Codex); the examples are written with `/`, Nixe converts them
- *Run* opens the run dialog with the arguments of the line in the field (`SkillsService.ask(skill, args)`); only where the terminal exists

A block with the call of another skill (`/other x`), or a line without `/`, stays plain text with no buttons. A change under the skill folders (`SkillsService.revision`) reads the examples of every open row again.

## The skill tab (#1159)

Clicking the call (`/name`) of a row opens the skill in its own tab (`TabsService.openSkill(file)`, `file` the vault-relative path of the `SKILL.md`, like the view `base`; opening it again focuses the tab in any pane). The view `skill` is not in `TAB_VIEWS`, so a restart does not restore it. The tab (`features/skills/skill-detail.component.ts`) shows the call, the argument hint, the origin and the error of the skill, the actions *Run…* (only where the terminal exists), *Copy call* and *Open SKILL.md*, the full description and, when the skill has an `EXAMPLES.md`, its examples directly with *Copy* and *Run* per call. Below the examples the collapsed section *How the skill works* (button with `aria-expanded`) shows, once expanded, the body of `SKILL.md` without its frontmatter, rendered through the `MarkdownService` (sanitized, like `EXAMPLES.md`; relative links do not resolve). The file is read when the section is expanded and again when a skill file changes while it is expanded; a read error shows a message in the section. The title is `/<name>`, the tooltip the file. A change under the skill folders updates the tab; a skill that is gone shows a message. Opening a note in the tab turns it into a note tab. The reading and rendering of the examples (`readExamplesState`) is shared with the sidebar rows (`core/skills/skill-examples.ts`).

## Running a skill (#1123)

*Run…* of a row, or the palette command *Run skill…* (group *Vault*; it lists the skills of the vault as `/name` and the chosen one opens the same dialog), opens the run dialog (`features/skills/skill-run-dialog.component.ts`, hosted by `app.component` while `SkillsService.runRequest` holds a skill):

- **Agent:** the agent of the setting, changeable in a select for this run only; the setting stays. An agent whose program is not on the `PATH` shows its install hint below the select.
- **Arguments:** one text field, the argument hint of the skill as placeholder; empty is allowed.
- **Run** calls `SkillsService.run(skill, args, agent)`, which calls `TerminalService.openSkill({ agent, skill, args })`. With the terminal off the usual dialog asks to enable it first. The core checks the start (`terminal_skill_check`); a refused start (agent not on the `PATH`: its install hint; a name that is not a skill of the vault) shows its text in the dialog, which stays open, and starts nothing. Else a terminal tab titled with the skill name opens and starts the agent ([terminal.md](frontend/terminal.md#run-a-skill)).

The start in the core is `terminal::skill_shell(agent, name, args, vault, path)`:

- the agent must be an entry of `SKILL_AGENTS`; program and arguments come from it, the frontend sends only the agent id, the skill name and the argument text, never a program or an argument list;
- the name must match `[a-z0-9][a-z0-9-]{0,63}` and be the name of a skill of the vault (`skills::list_with`); another name is refused;
- the program is the one found on the login `PATH` (`find_program`), else the install hint is the error. On Windows a bare name resolves to `<name>.exe`, `.cmd`, `.bat` in that order, the first `PATH` directory with a match wins, and a file without suffix (npm's sh shim) is never chosen; on Unix the lookup is unchanged;
- the arguments are `prompt_args` of the table followed by the prompt `skill_prompt(agent, name, args)` as **one** argv entry. No shell reads it: `; rm -rf ~`, `$(…)`, quotes and newlines reach the agent unchanged (tests in `terminal.rs` start a fake agent and read its argv back). The prompt starts with `/` or `$`, so it is never read as an option.
- On Windows a program found as `.cmd` or `.bat` (an npm shim) runs through `cmd.exe`, which parses its arguments again; for such a program a prompt with one of `" % ! ^ & | < > ( )` or a line break is refused with a message instead.

Not part of Nixe: one input per argument, a run without a terminal tab, agents outside the table.
