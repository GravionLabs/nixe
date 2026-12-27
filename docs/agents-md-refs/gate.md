# The gate script

- `scripts/check-changed.mts` is the template of the `implementation` skill of GravionLabs/skills: change only its `repository-settings` block.
- Against another base than `release/next`, set `DELIVER_BASE`: the Rust steps do not see `--base`.
