# Contributing to Nixe

Thank you for helping. By taking part you accept the [code of conduct](CODE_OF_CONDUCT.md).

## Report a bug or ask a question

- A bug: open an issue with the [bug report](https://github.com/GravionLabs/nixe/issues/new?template=user-bug.yml) form.
- A question about the use of Nixe: read the [user guide](https://gravionlabs.github.io/nixe/guide/) first.
- A vulnerability: never in a public issue, see [SECURITY.md](SECURITY.md).

For a larger change, open an issue before you write the code, so that we can agree on it first.

## Set up and change

The prerequisites and the commands to start the app are in the [README](README.md#development).
[AGENTS.md](AGENTS.md) has the conventions, for people as well as for agents, and
[docs/README.md](docs/README.md) maps the architecture.

- Every change ships with tests.
- A change of behavior, a command, a setting or the architecture updates its doc in `docs/`.
- Every text of the UI has a German translation ([docs/frontend/i18n.md](docs/frontend/i18n.md)).

## Checks

Before you open a pull request, run the tests of what you changed. CI runs the gate and the full suites.
To run the gate on your machine:

```bash
pnpm check:changed
```

It does not run everything. [AGENTS.md](AGENTS.md#checks) lists the checks that apply to some
changes only, such as `pnpm lint`, `pnpm build` and `pnpm e2e`.

## Pull requests

- Target `release/next`, not `main`.
- Use [Conventional Commits](https://www.conventionalcommits.org/) for commits and the title of the
  pull request, for example `fix(links): …`.

Your contribution is dual licensed under Apache-2.0 and MIT, as the [README](README.md#license) says.
