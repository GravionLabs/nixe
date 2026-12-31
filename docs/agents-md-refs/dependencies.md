# Raising dependencies, tools and action pins

- Tauri (`tauri`, `wry`, `tao`, `@tauri-apps/api`, `@tauri-apps/cli`) and the crates that follow it are raised by hand, all together, security fixes included. `.github/renovate.json5` lists them and says why.
- `oxlint`, `oxfmt` and `oxlint-tsgolint` (exact versions) are raised only together, by hand, with a green `src/testing/lint-probe.spec.ts`. That pull request also runs `pnpm format` and fixes the new findings.
