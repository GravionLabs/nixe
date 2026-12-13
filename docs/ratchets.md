# Ratchets

A ratchet counts one kind of debt against a baseline that can only shrink. `pnpm check:changed`
runs them (check `ratchets` of `.agents/config.json`); alone:

```sh
node .agents/skills/ratchet/scripts/run-ratchets.mts [--only <name>] [--prune]
```

The runner and `baseline.mts` come from the installed `ratchet` skill; the checks are
`scripts/ratchets/check-<name>-ratchet.mts`, their baselines `scripts/ratchets/baselines/`.

| Name | Counts per file |
|---|---|
| `file-size` | the lines of a source file above 500 |
| `skipped-tests` | switched-off tests (`.skip`, `.todo`, `xit`, `#[ignore]`) |
| `lint-suppressions` | `oxlint-disable`, `eslint-disable`, `stylelint-disable`, Rust `#[allow(` and `#[expect(`, also inside `cfg_attr`; the lint probes are left out |
| `test-waits` | real-time waits (`setTimeout`, `setInterval`) in `*.spec.ts` under `src/` and `extension/` |

- A new file or a higher count fails: remove the violation. A baseline that grew against the base
  branch fails too; only the owner merges an intended growth.
- A lower count fails as stale: run with `--prune` and commit the baseline.
- `--prune` never adds an entry or raises a count.

The tests are `src/testing/ratchets.spec.ts`.
