# Vault skills in Nixe

The skills of a vault (`.agents/skills/*` and `.claude/skills/*`, installed by `npx skills`, see [skills/vault.md](skills/vault.md)) are listed by the core command `skills_list` (#1120). The **Skills** view shows them (#1121).

![The Skills view](../site/public/screenshots/skills-light.png)

## The Skills view

An entry of the activity bar (`id: "skills"` in `core/shell/views.ts`), opened by the command *Show skills*. It needs an open vault and does not exist on iOS (desktop only, like Scripts; `supported` of `SkillsService` is `scriptsSupported()`).

One row per skill:

- the call (`/vault-clip`), the description and the argument hint (`<URL> [--summary]`) when the skill has one
- the origin: the `source` of `skills-lock.json` (`GravionLabs/nixe`), or *Local*
- the message of a skill whose frontmatter cannot be used (`error`)
- *Copy call* copies the reference to the skill in the syntax of the chosen agent (`/vault-clip ` for Claude, `$vault-clip ` for Codex), with a trailing space for the arguments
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
| `codex` | `codex <prompt>` | `$<name> <args>` | OpenAI Codex CLI docs (`codex [PROMPT]`, skills called with `$`); **not** checked against an installed CLI, check it before #1123 starts it |

The start itself (#1123) uses the start form of the table; it is not part of this change.

Not part of the view: running a skill (#1123), the body of `SKILL.md`.
