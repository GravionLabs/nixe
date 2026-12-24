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
| `i18n-unmarked` | user-visible texts under `src/app/` without `i18n` or `$localize` (below) |
| `e2e-flaky` | nothing per file: its baseline is the list of the e2e tests known to need the retry, one `#<issue> › <project> › <file> › <title>` per line ([demo.md](frontend/demo.md#a-test-that-needs-the-retry)) |

## Unmarked texts

`i18n-unmarked` leaves out `*.spec.ts` and `*.testing.ts`. It counts:

- in templates: text nodes and the attributes `title`, `aria-label` and `placeholder` (also
  `[title]`, `[attr.aria-label]`), and the string literals of their expressions that read as text.
  `i18n` on an element covers its content, `i18n-<attribute>` one attribute;
- in TypeScript: string literals that read as text (a capitalized word or two words) passed to a UI
  sink: keys, class fields and DOM properties such as `title`, `label`, `message`, `summary` or
  `placeholder`; variables named `message`, `notice`, `warning`, `title` or `label`; `.set(…)` of a
  signal ending in `error`, `notice`, `message`, `warning` or `status`; `setAttribute` of the three
  attributes; `alert`, `ask`, `confirm`, `message`, `notify`, `prompt`.

The lists are in `scripts/ratchets/check-i18n-unmarked-ratchet.mts`. It is a heuristic: a text that
reaches the user another way (a function's return value) is not counted, and a false positive
(a product name, a font list) stays in the baseline.

- A new file or a higher count fails: remove the violation. A baseline that grew against the base
  branch fails too; only the owner merges an intended growth.
- A lower count fails as stale: run with `--prune` and commit the baseline.
- `--prune` never adds an entry or raises a count.

The tests are `src/testing/ratchets.spec.ts`.
