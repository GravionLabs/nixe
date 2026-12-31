# Agent guide

Nixe is a Tauri 2 desktop app with an Angular frontend and a Rust core.

## Checks

Before a commit, run the tests of what you changed (`pnpm exec vitest related --run <files>`, for Rust the tests of the module) and format, lint and type check of the changed files. The gate is `pnpm check:changed`; leave it and the full suites to the checks of the pull request.

The gate runs no ESLint: after a change of an `.html` template run `pnpm lint`.

## Conventions

- A change of behavior, a command, a setting or the architecture updates the doc of its area in `docs/` in the same pull request.
- Commits and branches follow the `github-issue` skill; pull requests target `release/next`.

## Read before

- Before changing the architecture, read `docs/architecture.md` and the doc of its area in `docs/`.
- Before changing UI, read the base guide `node_modules/@gravionlabs/helix-ui/styleguide/STYLEGUIDE.md`, then `docs/STYLEGUIDE.md`.
- Before raising a dependency, a tool version or an action pin, read `.github/renovate.json5`.
- Before changing the gate script or running the gate against another base, read `docs/agents-md-refs/gate.md`.
- Before writing an issue or changing a milestone, read `docs/agents-md-refs/planning.md`.
- Before adding or changing a UI text, read the sections "Marking and extracting texts" and "German translation and the check" of `docs/frontend/i18n.md`.
- Before adding or renaming an Angular file or class, read `docs/adr/0012-keep-the-role-suffixes-of-angular-classes.md`.
- Before changing a vault, school or teach skill (`skills/vault/`, `skills/school/`, `skills/teach/`), read `docs/skills/vault.md`.
