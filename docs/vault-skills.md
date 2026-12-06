# Vault skills in Nixe

The skills of a vault (`.agents/skills/*` and `.claude/skills/*`, installed by `npx skills`, see [skills/vault.md](skills/vault.md)) are listed by the core command `skills_list` (#1120). The **Skills** view shows them (#1121).

![The Skills view](../site/public/screenshots/skills-light.png)

## The Skills view

An entry of the activity bar (`id: "skills"` in `core/shell/views.ts`), opened by the command *Show skills*. It needs an open vault and does not exist on iOS (desktop only, like Scripts; `supported` of `SkillsService` is `scriptsSupported()`).

One row per skill:

- the call (`/vault-clip`), the description and the argument hint (`<URL> [--summary]`) when the skill has one
- the origin: the `source` of `skills-lock.json` (`GravionLabs/nixe`), or *Local*
- the message of a skill whose frontmatter cannot be used (`error`)
- *Open* opens its `SKILL.md` in the editor (a tab of its own)

A filter field narrows the rows by name and description (case is ignored; `/` before the name is optional).

States: placeholders while the list is first read; without a skill a short text and, when the vault has a `skills-lock.json`, the button *Update vault skills* (the command of [`VaultSkillsService`](../src/app/core/workspace/vault-skills.service.ts)); a failed read says so and offers *Retry*.

## When the list is read

`SkillsService` (`src/app/core/skills/`, modelled on `ScriptsService`) reads the list when the view opens, when the open vault changes, and when the vault watcher reports a change under `.agents/skills/`, `.claude/skills/` or of `skills-lock.json` (`touchesSkills`, called from `AppEventsService`). A list read for a vault that is no longer open is dropped; of two reads in a row the later one wins.

Not part of the view: the agent setting and copying of skills (#1122), running a skill (#1123), the body of `SKILL.md`.
