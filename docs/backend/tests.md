# Rust tests: scratch directories

A test that needs a directory uses a guard that removes it when it drops, also when the test panics:

- Unit tests (`src-tauri/src/`): `crate::test_dir::TestDir::new("nixe-<area>-<name>-")` (`src/test_dir.rs`, test builds only). It derefs to `&Path` and its path is canonical.
- Integration tests (`src-tauri/tests/it/`): `use crate::test_dir::TestDir;` (`main.rs` includes the same file once), or use `tempfile::TempDir`.
- Bind the guard to a variable that lives as long as the path is used. `tmp("x").join("v")` drops the guard at the end of the statement, so the directory is gone (and a later `create_dir_all` recreates it as a leak). A helper that returns a path built from the guard returns the guard too.
- A test never builds `env::temp_dir().join(format!("...{}", std::process::id()))` by hand. With the process id in the name every `cargo test` run creates a new directory, and "remove it before create" only clears the same pid. In 2026-11 thousands of such directories filled the 1,048,576 inodes of a tmpfs `/tmp` (ENOSPC, the desktop froze).
- A fixed path of the product (`piped::file_path()`) is not written by a test: the code under test takes the path, and the test passes one below its `TestDir`.

`pnpm check:temp-dirs` (`scripts/check-test-temp-dirs.mjs`, in the `checks` CI job, which runs on every pull request) fails for a tracked Rust file under `src-tauri` whose test code names `env::temp_dir()`, creates files, and has neither a guard (`TestDir`, `TempDir`, `tempdir(`, `tempfile::`) nor a `remove_dir_all` after use. It is a per-file heuristic: it does not replace the review of the guard's lifetime above. To check a run, set `TMPDIR` to an empty directory, run `cargo test` and list it.

## One integration test binary

The integration tests are one binary, `it`: `src-tauri/tests/it/main.rs` declares one `mod` per topic. A new test file is a module there, not a new file directly under `tests/`: each of those is a binary of its own that links the whole crate. `cargo test --manifest-path src-tauri/Cargo.toml --test it <module>::` runs one module. The modules share one process and run in parallel, so a test changes no environment variable or working directory of the process. A process a test starts gets no `NIXE_*`, `POIMEN_*` or `HERDR_*` variable and a `HOME` below its `TestDir` (`command` in `tests/it/mcp.rs`).

Debug and test builds keep line tables only for the crate and no debuginfo for dependencies (`[profile.dev]` in `src-tauri/Cargo.toml`): a backtrace names file and line of the crate, a debugger shows no variables. For one session with full debuginfo set `CARGO_PROFILE_DEV_DEBUG=true`.

## What belongs in `tests/it/`

A rule is tested once, at the cheapest layer that owns it: usually a unit test next to the function in `src/`. A test belongs in `tests/it/` when it shows something a unit test cannot:

- the protocol of `nixe mcp` (the listed tools, their annotations, their arguments and results),
- flags and how the command line reads its arguments (one search with a leading minus shows that the term is not read as an option),
- exit codes (`CliError::Usage`, `CliError::Failed`, the process of `nixe mcp`) and output formats,
- that a tool or a command calls its guard: one refusal per writing MCP tool through the server, which leaves the vault unchanged. The list of bad paths or values is in the unit test of the guard,
- the parts working together (a write, then a search that finds it), or a check of the whole crate or repository.

A rule that can only be reached through the process becomes a function with its own unit test first.

## End to end in a real web view

The unit tests use a fake renderer. The web views are checked with a built app by the `pdf-export` job of `ci.yml` (`pnpm tauri build --debug --no-bundle`, then `node scripts/pdf-export-e2e.mjs src-tauri/target/debug/nixe [folder for the PDFs]`; on Linux with `dbus-run-session -- xvfb-run -a`: on the user bus of a CI runner every app start waits 25 s for `xdg-desktop-portal`, #1704). On a pull request the job runs only when the `changes` job sets `pdf=true` (#1700): a changed input of the export or of the platform build (`ci.yml`, these scripts, `Cargo.toml`/`Cargo.lock`/`build.rs`/`tauri*.json`/`capabilities/`, the toolchain, `package.json`/`pnpm-lock.yaml`/`patches/`/`angular.json`/`tsconfig*.json`, the export path of the crate and `links/`, the core folders the frontend export imports, the top-level `src/*` files), a changed non-test `.rs` file below `src-tauri/src/` with a platform `cfg` (it is the only job that builds the app on macOS and Windows), or an error while listing the files. A new import of `core/export/` from another core folder fails `src/testing/ci-changes.spec.ts` until the folder is in the list of `ci.yml`. Pushes and manual runs always run it.

- `scripts/pdf-export-e2e.mjs`: the silent PDF of `nixe export`, on Linux, macOS and Windows.
- `scripts/link-archive-e2e.mjs`, run by the former: the PDF and the DOM of a saved link on Linux, macOS and Windows and its screenshot on macOS and Windows (`AppRenderer` of `links/render.rs`). It serves a page 3000 CSS pixels high on `127.0.0.1` and checks that each DOM holds the text that the script of the page wrote, that each PDF has at least two pages and that each PNG is at least twice as high as wide and holds the colored block of the bottom of the page; on Windows each PNG is 1280 pixels wide. On Windows it also renders an address without a server and one that answers with a download: each ends with exit code 1, writes no PDF and no DOM, and no downloaded file reaches the Downloads folder.

A debug build renders from the command line for it: with `NIXE_RENDER_E2E=<url>` and `NIXE_RENDER_E2E_OUT=<folder>` it starts without its main window, renders the page twice in one process (`page.pdf`, `page-2.pdf`, on macOS and Windows also `page.png`, `page-2.png`) and ends, with exit code 1 and the reason on stderr when a render failed. The code is behind `cfg(debug_assertions)`: a release build ignores both variables.

## Start check of the built app

The `start-check` job of `ci.yml` checks on Linux that the built app starts at all (#1950, after the white window of #520): it opens a copy of `fixtures/vault` and has to show the text of its `Index.md`, without a CSP violation since the start. The dev app and the demo build have no CSP, so only this check and a packaged app see one. It does not cover the release bundle, macOS, Windows or the phone apps, and it clicks nothing. Run it locally with

```sh
pnpm tauri build --debug --no-bundle
node scripts/start-check-e2e.mjs src-tauri/target/debug/nixe
```

(on Linux in front of `node`: `dbus-run-session -- xvfb-run -a`). The script keeps `HOME` and the XDG data, config and cache folders of the run in a temporary folder and removes it. The check is made for Linux: on macOS the web view keeps its own data outside of that folder, and on Windows the app data and the log stay in their usual places. It fails, with the reason and the last lines of `nixe.log`, when no report comes within two minutes (it then stops the app), when the app ends without one, or when the report names a CSP violation or something missing.

With `NIXE_START_E2E=<file>` a debug build runs alone (no single instance, shortcut or tray), injects `src-tauri/src/start_check/page.js` before the scripts of the page, writes the result to the file and quits. The result holds the open vault and note, the text on screen, what is `missing` (also after 60 seconds without a rendered note) and the CSP `violations`. The code is behind `cfg(debug_assertions)`: a release build ignores the variable.

On a pull request the job runs when the `changes` job sets `start=true`: a change of `src/`, `src-tauri/`, the lock files and build configuration (`package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `patches/`, `angular.json`, `tsconfig*.json`, `.cargo/`, `rust-toolchain.toml`, `.github/actions/pnpm-cache/`), a file the crate embeds, `fixtures/vault/`, the script or `ci.yml`, or an error while listing the files. Pushes and manual runs always run it.

## Frontend tests on a crate change

The cheap checks of the whole repository (format, lint, `check:temp-dirs`, the ratchets, `i18n:check`) run in the `checks` job of `ci.yml` on every pull request. `pnpm test` (vitest, with the extension tests), `pnpm build` and the extension build run in the `frontend` job only when the `changes` job sets `tests=true` (#1701). It is `false` only when every changed file lies in a set that neither vitest nor the builds read: an edited (not added, removed or renamed) file under `docs/`, and any file below `site/`, `src-tauri/src/`, `scripts/ratchets/baselines/` and of the `.rs` files of `src-tauri/tests/` and `src-tauri/tests/it/`, except the files a spec reads (`tests_keep` of `ci.yml`: `docs/README.md`, the docs a spec checks, `site/package.json`, `site/pnpm-workspace.yaml`, `lib.rs`, `command_error.rs`, `native_host.rs`, `plugins/code.rs`). Any other file, an error while listing the files, a push and a manual run give `true`.

`src/testing/ci-test-inputs.spec.ts` fails when a spec, a test or a test helper names an existing path of that set: add the path to `tests_keep`, or, when the spec does not read it (a fixture, a test title), to the `ALLOWED` list of the guard with the reason. A spec that reads a folder by a computed path is not seen by the guard. A check of the crate's sources belongs in `src-tauri/tests/` (the `rust` job runs it for every crate change): `tests/it/test_modules.rs` checks that every `mod tests` below `src/` is under `#[cfg(test)]`. An edited doc that breaks the anchor check or the link check (every relative link to a `.md` file in `docs/`, `skills/`, `evals/` and the root) of `src/testing/docs-map.spec.ts` shows on the push run of `release/next`.

## Clippy and cargo-deny

```sh
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo deny --manifest-path src-tauri/Cargo.toml check
```

- The lint levels are in `src-tauri/Cargo.toml` (`[lints]`), their settings in `src-tauri/clippy.toml`. A finding is fixed, or suppressed in place with `#[expect(…, reason = "…")]` (`#[allow]` and a suppression without a reason are findings). Code of one platform is linted only when built for it. Each suppression counts against the `lint-suppressions` [ratchet](../ratchets.md).
- `unsafe` code is denied; each FFI site carries its own `#[expect(unsafe_code, reason = "…")]`.
- `cargo deny` (`src-tauri/deny.toml`: advisories, licenses, bans, sources) needs the network for the RustSec database, and version 0.21 or later for the `expiry` of an ignored advisory. Every exception there names its reason; after its `expiry` the advisory is reported again.
