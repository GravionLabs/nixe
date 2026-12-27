# Agent guide

Nixe is a Tauri 2 desktop app: an Angular frontend (`src/`) and a Rust core (`src-tauri/`). See `docs/README.md` for the architecture.

## Setup

- Node version: `.nvmrc`. Package manager: pnpm (`pnpm install --frozen-lockfile`).
- Rust: 1.100.1, pinned in `rust-toolchain.toml` (CI and the release workflow read it); the crate is `src-tauri/Cargo.toml`.
- Dependencies: a release younger than 7 days is not installed (`minimumReleaseAge` in `pnpm-workspace.yaml`). Renovate (`.github/renovate.json5`, run daily by `.github/workflows/renovate.yml`) opens the update pull requests against `release/next` (weekly on Monday, lock file maintenance on the first Monday of the month, security fixes at any time) with the same 7 days from the preset `github>GravionLabs/ci`, and dedupes `pnpm-lock.yaml` after an update (`postUpdateOptions: ["pnpmDedupe"]`); the preset `github>GravionLabs/ci:release-next` puts every non-major update and security fix into one pull request and every major into a second one, so the config sets no `groupName` of its own. Tauri (`tauri`, `wry`, `tao`, `@tauri-apps/api`, `@tauri-apps/cli`) and the crates that follow it (`webkit2gtk`, `javascriptcore-rs`, `gtk`, `cairo-rs`, `objc2`, `objc2-*`, `block2`, `webview2-com`, `windows-core`) are disabled in the config, security fixes included: they are raised by hand, all together (`src-tauri/Cargo.toml` and `package.json` allow patch releases of Tauri only). The 7-day rule does not apply to GravionLabs/agent-scripts: own code, a new release is taken at once.
- Workflows reference actions of other owners by the commit SHA of a release with the version as comment (`owner/action@<sha> # v1.2.3`); Renovate raises the pins. Reusable workflows and actions of GravionLabs/ci follow the moving major tag (`GravionLabs/ci/...@v1`; policy in `.github/zizmor.yml`).

## Checks

Before a commit, run the tests of what you changed (`pnpm exec vitest related --run <files>`, for Rust the tests of the module) and format, lint and type check of the changed files. Leave the gate and the full suites to the checks of the pull request. Run it here only when the change is about these checks themselves or a person asks for it, once and never two at the same time. When a check of the pull request fails, run that test or step here before you push the fix.

The gate is `pnpm check:changed` (`.agents/config.json` `gate`): on the files changed against the base it runs the format check, oxlint, Stylelint, the type check of the app and `vitest related` (for a changed `*.component.html` or `*.component.css` also the spec of that component), then the `checks` of the config (`check:temp-dirs`, `i18n:check`, the [ratchets](docs/ratchets.md), and the Rust steps when `src-tauri/` or a file the crate embeds changed, `crate_embeds` in `ci.yml`). It prints failures only, and one line on a pass. The base is `--base=<ref>`, else `$DELIVER_BASE`, else `release/next`; The Rust steps do not see `--base`; set `DELIVER_BASE` to move their base.

The gate does not run these; run them when they apply. CI runs the full suites.

| When | Command |
|---|---|
| An `.html` template changed, or before relying on lint warnings (the gate runs no ESLint and lets warnings pass) | `pnpm lint` |
| `extension/` changed | `pnpm --filter nixe-extension test` |
| Frontend build | `pnpm build` |
| End-to-end tests (Playwright, demo build, with the axe accessibility scan; a required check for frontend changes in CI, see `docs/frontend/demo.md`) | `pnpm e2e` |
| A view changed: screenshots of the docs and the site | `pnpm screenshots [name...]` |
| `site/` changed (Astro Starlight, see `docs/site.md`) | `cd site && pnpm install --frozen-lockfile && pnpm test && pnpm build` |

Translations: every text has a German one and `messages.json` is current (`i18n:check`). A new text: mark it, `pnpm i18n:extract`, add its id to `src/locale/messages.de.json` (`docs/frontend/i18n.md`).

`scripts/check-changed.mts` is the template of the `implementation` skill of GravionLabs/skills: change only its `repository-settings` block.

Run `pnpm format` (oxfmt, `.oxfmtrc.json`) and `cargo fmt --manifest-path src-tauri/Cargo.toml` to fix formatting. oxfmt formats the TypeScript, the Angular templates, the styles and the JSON/YAML configs; Markdown, `docs/`, `fixtures/`, `site/` and `src-tauri/` are left out.

`pnpm lint` runs oxlint (`.oxlintrc.json`, type-aware, Angular rules through the `@angular-eslint/eslint-plugin` JS plugin) on the TypeScript, ESLint (`eslint.config.mjs`) on the `.html` templates only and Stylelint (`stylelint.config.mjs`) on `src/**/*.{css,scss}`; warnings fail it too. The last two run the `@gravionlabs/helix-lint` preset; an exception is an entry with a reason in `scripts/lint/helix-allow.json`, and the colors `src/styles.scss` already had are frozen in `stylelint-suppressions.json` (at the root, where Stylelint reads it by itself). `pnpm lint:fix` applies the safe fixes. `src/testing/lint-probe/` and `e2e/lint/*.probe.ts` break known rules on purpose and are ignored by the oxlint and Stylelint configs (so `pnpm lint` and the gate agree); `src/testing/lint-probe.spec.ts` fails when one of them stops being reported, so raise oxlint, oxfmt and oxlint-tsgolint (exact versions) only together, by hand and with a green probe: Renovate leaves the three alone (`.github/renovate.json5`), and that pull request also runs `pnpm format` and fixes the new findings.

## UI

- Before changing UI, read the base guide `node_modules/@gravionlabs/helix-ui/styleguide/STYLEGUIDE.md`, then [`docs/STYLEGUIDE.md`](docs/STYLEGUIDE.md), which lists this project's rules and deviations; read a deep-dive file of either when its condition applies. Both are binding: a deviation needs a reason in the PR description.
- The mapping of the controls to Helix primitives: `node_modules/@gravionlabs/helix-ui/styleguide/components.md`, section "Which primitive replaces which raw element". Exceptions to the lint rules for UI: `scripts/lint/helix-allow.json`.

## Conventions

- Every change ships with tests. A Rust test that needs a directory uses `TestDir` or `tempfile::TempDir`, never a hand-made name under `env::temp_dir()` (`docs/backend/tests.md`, `pnpm check:temp-dirs`).
- Documentation ships with the change: a PBI or bug that changes behavior, a command, a setting or the architecture updates the doc of its area in `docs/` in the same pull request, and its Definition of Done names that file. Docs-only issues are for ADRs and catch-ups, not one per milestone or Feature. When a milestone is created, renumbered or closed, `docs/roadmap.md` follows.
- Names of Angular files and classes: [ADR 0012](docs/adr/0012-keep-the-role-suffixes-of-angular-classes.md).
- Before changing a vault, school or teach skill (`skills/vault/`, `skills/school/`, `skills/teach/`), read [`docs/skills/vault.md`](docs/skills/vault.md), [`docs/skills/school.md`](docs/skills/school.md) or [`docs/skills/teach.md`](docs/skills/teach.md): what each skill does and its constraints. They install with `npx skills add GravionLabs/nixe --skill <name>`; their tests are `test/skills/` (run by `pnpm test`); evals: `evals/README.md`.
- Commits and branches follow the `github-issue` skill; pull requests target `release/next`.
