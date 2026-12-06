# ADR 0017: The vault skills live in this repository

- Status: Accepted (owner, 2026-12-06)
- Date: 2026-12-06
- Issues: #1067 (Feature #1066)
- Supersedes: the decision "skills are distributed with `npx skills` from `GravionLabs/skills`" of
  2026-11-22 (Epic #434, GravionLabs/skills#923)
- Supplements: [ADR 0007](0007-vault-configuration-in-nixe.md)

## Context

The skills an agent uses in a notes vault are the groups `vault` (nine skills, among them
`vault-setup`, `vault-inbox`, `vault-pdf`) and `school` (five skills). On 2026-11-22 the owner
decided that they live in GravionLabs/skills, beside the skills for code repositories, and that a
vault installs them with `npx skills add GravionLabs/skills --skill …`.

Since then the vault skills have become a part of Nixe in all but place:

- They read `.nixe/config.json`, the contract of [ADR 0007](0007-vault-configuration-in-nixe.md),
  and follow the role rules of #438.
- `vault-pdf` needs `nixe export` of a minimum version and probes for it.
- Nixe starts `/vault-setup update` itself (the terminal preset `claude-vault-setup`) and offers
  "Update vault skills" for a vault with a `skills-lock.json`.
- GravionLabs/skills already treats them as foreign: its preset `all` leaves `vault` and `school`
  out, because they are for notes vaults and not for code repositories.

A change of the contract (a new role, a new flag of `nixe export`) therefore needs two pull
requests and two releases in two repositories, in the right order. The next steps make the coupling
tighter: a vault type becomes a profile that the core applies (#1083), "New vault" creates a vault
from it (#758), and the teacher skills are added (#1072).

Facts found while planning:

- `npx skills` reads the default branch of the source repository.
- `npx skills add GravionLabs/nixe --list` finds no skill today: the development skills this
  repository has installed in `.agents/skills/` and `.claude/skills/` are not offered.
- `vitest.config.mts` includes only `src/**/*.spec.ts`; `pnpm test` runs `vitest run`.
- `.github/workflows/ci.yml` runs the jobs `frontend`, `rust` and `pdf-export` on every pull
  request to `main` and `release/**`, without a path filter. The job `ci` aggregates them and is
  the required check.

## Decision

### Place

The groups live in `skills/<group>/<skill>/` of this repository: `skills/vault/`, `skills/school/`
and, when it is built, `skills/teach/`. The install source is `GravionLabs/nixe`:

```sh
npx skills add GravionLabs/nixe --skill vault-setup vault-inbox -y
```

This repository has no marketplace file and no group list. A group is its folder. What a profile
installs is the skill list of the profile (first `vault-setup/assets/profiles.json`, later the
profile manifest of #1083).

### Channel

A skill change reaches the vaults with the release that merges `release/next` into `main`, because
`npx skills` reads `main`. So `main` always holds the skills that fit the released Nixe, and a
skill may rely on a command of that release.

An urgent skill fix takes the same way as an urgent fix of the app: a patch release. Nothing is
pushed to `main` directly.

A skill that needs a command or a flag of Nixe probes for it and stops with a message when the
installed Nixe is older, as `vault-pdf` does for `nixe export`. The skills on `main` can be newer
than the Nixe a user has installed.

### The development skills stay out

The skills this repository uses for its own development stay installed in `.agents/skills/` and
`.claude/skills/`. A vault must never be offered them. Today `npx skills` does not list them. The
pull request that adds `skills/` (#1068) checks `npx skills add GravionLabs/nixe --list` on its
branch: the list holds the vault skills and nothing else. If a later version of `npx skills` starts
to list installed skills, the profile lists keep a vault correct, because every documented install
names its skills with `--skill`; an install without `--skill` is not documented anywhere.

### Checks

- The tests of the skills are ported from GravionLabs/skills to `test/skills/<group>/`, with the
  helpers they need in `test/helpers/`. `vitest.config.mts` includes `test/**/*.test.ts`, so
  `pnpm test` and the job `frontend` run them. They need `pwsh`, which the runner has.
- The evals are copied to `evals/`. They are run by hand before a release that changes a skill
  text; `evals/README.md` says how. They are not part of the gate.
- The skill audits (`skill-audit`, `skill-slim`, `skill-write`) stay skills of GravionLabs/skills
  and are installed here as development skills when someone works on a skill text.
- A pull request whose changed files all lie below `skills/`, `test/skills/`, `test/helpers/`,
  `evals/` or `docs/skills/` skips the jobs `rust` and `pdf-export`. `frontend` always runs, and
  the aggregate job `ci` counts a skipped job as passed. The workflow change is its own pull
  request (#1097), because `.github/workflows/` is a protected path.

### Docs

The group references move from `docs/agents-md-refs/` of GravionLabs/skills to
`docs/skills/<group>.md` here. `AGENTS.md` points to them under the condition "before changing a
vault skill".

### Profile assets

The folders, templates and `CLAUDE.md` sections of a profile stay assets of `vault-setup` (and of
`school-summary` for the school profile) for now. They are the one source of a vault type. How they
become manifests that the core applies is the decision of #1084; this ADR only fixes that they live
in this repository and nowhere else.

### The old source

A vault that installed its skills from GravionLabs/skills has that source in `skills-lock.json`.

- `vault-setup update` moves such a vault: it installs the vault skills from `GravionLabs/nixe` and
  takes the old source out of the lock (#1069).
- A vault that has not moved still has the `vault-setup` of the old source, which does not know the
  move. So Nixe starts it: for a lock that names `GravionLabs/skills` for a vault skill, the update
  command of Nixe first installs `vault-setup` from `GravionLabs/nixe` and then offers
  `/vault-setup update` (#1070). Without Nixe the two commands are in the changelog of
  GravionLabs/skills and in the README of the retired templates.
- The groups are removed from GravionLabs/skills only after the Nixe release that ships them and
  the move (GravionLabs/skills#1541 waits for #1066). After the removal a vault that did not move
  keeps its installed skills; `npx skills update` no longer changes them.
- Nixe and `vault-setup update` keep recognizing the old source for one year after that release.
  Then the code for it is removed.

### Epic #434

The outcome of the Epic then reads: "A vault that Nixe and the agents work on has one documented
layout: Nixe's own settings in `.nixe/` (no longer `.obsidian/`), a clear rule for what goes into
Git, and skills that come from this repository and can be updated in the vault."

## Consequences

- A change of the vault contract and of the skills that use it is one pull request and one release.
- Vault skills are planned and tracked where the vault features are planned.
- A skill fix waits for a Nixe release. Until now a release of GravionLabs/skills was enough.
- This repository gets a second kind of content with its own tests. Without the path filter a
  change of one skill text would wait for the Rust and PDF jobs.
- Every existing vault has to move once. Until it does, it gets no skill updates.
- The skill tooling (audit, trigger evals, the marketplace check) is not available here as a gate.
  The folder check in the tests replaces the marketplace check.
- GravionLabs/skills loses three test files and two groups and keeps only skills for code
  repositories.

## Alternatives

- **Stay in GravionLabs/skills.** No move and no migration of vaults. The coupling across two
  repositories and two release trains stays and grows with profiles and "New vault". Not taken.
- **A repository `nixe-skills`.** It would need its own CI, releases and milestones, and has
  neither the skill tooling of GravionLabs/skills nor the code of Nixe beside it. The two-release
  problem stays. Not taken.
- **Bundle the skills with the app and install them from the bundle, without `npx skills`.** No
  network and an exact version match. It needs an installer and an updater of our own for every
  agent host that `npx skills` already serves, and it does not work for someone without Nixe. It
  can be added later on top of this place; it is not needed to move.
- **Read the skills from `release/next` or a tag instead of `main`.** `npx skills` and its lock
  have no documented way to pin a vault to a tag that follows the installed Nixe. Not taken; the
  probe in the skill covers the gap.
