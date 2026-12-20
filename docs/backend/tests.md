# Rust tests: scratch directories

A test that needs a directory uses a guard that removes it when it drops, also when the test panics:

- Unit tests (`src-tauri/src/`): `crate::test_dir::TestDir::new("nixe-<area>-<name>-")` (`src/test_dir.rs`, test builds only). It derefs to `&Path` and its path is canonical.
- Integration tests (`src-tauri/tests/`): include the same file with `#[path = "../src/test_dir.rs"] mod test_dir;`, or use `tempfile::TempDir`.
- Bind the guard to a variable that lives as long as the path is used. `tmp("x").join("v")` drops the guard at the end of the statement, so the directory is gone (and a later `create_dir_all` recreates it as a leak). A helper that returns a path built from the guard returns the guard too.
- A test never builds `env::temp_dir().join(format!("...{}", std::process::id()))` by hand. With the process id in the name every `cargo test` run creates a new directory, and "remove it before create" only clears the same pid. In 2026-11 thousands of such directories filled the 1,048,576 inodes of a tmpfs `/tmp` (ENOSPC, the desktop froze).
- A fixed path of the product (`piped::file_path()`) is not written by a test: the code under test takes the path, and the test passes one below its `TestDir`.

`pnpm check:temp-dirs` (`scripts/check-test-temp-dirs.mjs`, in the `frontend` CI job) fails for a tracked Rust file under `src-tauri` whose test code names `env::temp_dir()`, creates files, and has neither a guard (`TestDir`, `TempDir`, `tempdir(`, `tempfile::`) nor a `remove_dir_all` after use. It is a per-file heuristic: it does not replace the review of the guard's lifetime above. To check a run, set `TMPDIR` to an empty directory, run `cargo test` and list it.

## End to end in a real web view

The unit tests use a fake renderer. The web views are checked with a built app by the `pdf-export` job of `ci.yml` (`pnpm tauri build --debug --no-bundle`, then `node scripts/pdf-export-e2e.mjs src-tauri/target/debug/nixe [folder for the PDFs]`; on Linux with `dbus-run-session -- xvfb-run -a`: on the user bus of a CI runner every app start waits 25 s for `xdg-desktop-portal`, #1704). On a pull request the job runs only when the `changes` job sets `pdf=true` (#1700): a changed input of the export or of the platform build (`ci.yml`, these scripts, `Cargo.toml`/`Cargo.lock`/`build.rs`/`tauri*.json`/`capabilities/`, the toolchain, `package.json`/`pnpm-lock.yaml`/`patches/`/`angular.json`/`tsconfig*.json`, the export path of the crate and `links/`, the core folders the frontend export imports, the top-level `src/*` files), a changed non-test `.rs` file below `src-tauri/src/` with a platform `cfg` (it is the only job that builds the crate on macOS and Windows), or an error while listing the files. A new import of `core/export/` from another core folder fails `src/testing/ci-changes.spec.ts` until the folder is in the list of `ci.yml`. Pushes and manual runs always run it.

- `scripts/pdf-export-e2e.mjs`: the silent PDF of `nixe export`, on Linux, macOS and Windows.
- `scripts/link-archive-e2e.mjs`, run by the former: the PDF of a saved link on Linux and macOS and its screenshot on macOS (`AppRenderer` of `links/render.rs`). It serves a page 3000 CSS pixels high on `127.0.0.1` and checks that each PDF has at least two pages and that each PNG is at least twice as high as wide and holds the colored block of the bottom of the page.

A debug build renders from the command line for it: with `NIXE_RENDER_E2E=<url>` and `NIXE_RENDER_E2E_OUT=<folder>` it starts without its main window, renders the page twice in one process (`page.pdf`, `page-2.pdf`, on macOS also `page.png`, `page-2.png`) and ends, with exit code 1 and the reason on stderr when a render failed. The code is behind `cfg(debug_assertions)`: a release build ignores both variables.

## Clippy and cargo-deny

```sh
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo deny --manifest-path src-tauri/Cargo.toml check
```

- The lint levels are in `src-tauri/Cargo.toml` (`[lints]`), their settings in `src-tauri/clippy.toml`. A finding is fixed, or suppressed in place with `#[expect(…, reason = "…")]` (`#[allow]` and a suppression without a reason are findings). Code of one platform is linted only when built for it. Each suppression counts against the `lint-suppressions` [ratchet](../ratchets.md).
- `unsafe` code is denied; each FFI site carries its own `#[expect(unsafe_code, reason = "…")]`.
- `cargo deny` (`src-tauri/deny.toml`: advisories, licenses, bans, sources) needs the network for the RustSec database, and version 0.21 or later for the `expiry` of an ignored advisory. Every exception there names its reason; after its `expiry` the advisory is reported again.
