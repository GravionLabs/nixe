# Releasing

`.github/workflows/release.yml` builds the installers. Only a push to `main` signs and notarizes the macOS bundles
(aarch64 and x86_64), signs the Android APK and publishes the release ([Order of a release](#order-of-a-release)). Every
other run builds unsigned, without secrets, and publishes nothing.

## When installers are built

An installer costs many runner minutes, and all repositories of the account share the runners (#2051):

| When                                                                | What                                                    |
| ------------------------------------------------------------------- | ------------------------------------------------------- |
| A push to `main`, the merge of the release pull request             | all, published                                          |
| A pull request that changes how the app is packed                   | those it concerns, on each of its pushes                |
| The label `build:installers` on a pull request                      | all, once, for its present head                         |
| A run by hand: `gh workflow run release.yml --ref <branch>`         | all, for that branch                                    |

- `scripts/installers.mts` has the list of the files that say how the app is packed, with the installers each one
  concerns: `src-tauri/windows/**` only Windows, `tauri.conf.json`, `tauri.release.conf.json` and the building jobs of
  `release.yml` all of them. `paths` of the workflow names the same files; `src/testing/installers.spec.ts` compares them.
- The release pull request (head `release/next` or `partition/release-*`) holds everything since the last release, so it builds nothing by
  itself. **Set the label on it before the merge**: a fault that only shows in packaging is otherwise found by the
  release.
- `installers-label.yml` starts `release.yml` by hand on the branch, and its jobs show in the checks of the pull request.
  A later push does not repeat it; remove the label and set it again. It takes the triage role to set a label. The
  branch has to be in this repository, not in a fork.
- The files are artifacts of the run (`installers-*`) for 7 days. macOS refuses an unsigned app that was downloaded,
  until `xattr -dr com.apple.quarantine <app>`, and Android installs no unsigned APK.
- The jobs `test` and `e2e` run on a push to `main` only. `ci.yml` runs the same tests for every pull request and every
  push to `release/next`, except that its browser tests run in the dark theme only those tagged `@theme`; `e2e` runs all
  of them in both themes (#2063).

A pre-release version (GitVersion label, for example `1.1.0-beta004`) builds the Windows installer as NSIS only
(`--bundles nsis`): WiX accepts only a numeric pre-release identifier up to 65535 for an MSI. A stable version builds
every target. `src-tauri/tests/it/release_workflow.rs` fails when the workflow loses that condition.

Runs of `release.yml` share a concurrency group per ref. Runs on `main` are queued and never cancelled, so two releases
cannot push the changelog commit to `main` at once (#1598). A pull request run cancels its older run; a build that the
label asked for is a run of the branch, which no push cancels. GitHub keeps one
pending run per group: a third run queued behind a running one replaces the pending one. Every job has a
`timeout-minutes` (`release.yml`); `src-tauri/tests/it/release_workflow.rs` fails when one is missing or the concurrency
group loses its cancel rule.

## Runner images

Every Linux job names its image (`ubuntu-26.04`), none follows `ubuntu-latest`, so an image changes only by a pull
request; `.github/actionlint.yaml` lists the label. The one exception is the Linux build of the release: `LINUX` in
`scripts/installers.mts` stays on `ubuntu-24.04`, because the glibc and the WebKitGTK of that image are the minimum the
installers need. Renovate reads the images of the workflow files only, so no automatic update changes it.
`src/testing/runner-images.spec.ts` holds the other images, `src/testing/installers.spec.ts` that of the build.

## Caches

The repository has 10 GB of Actions caches (#1872). Over that, GitHub evicts the least recently used ones, and those of
`release/next`, which pull requests against it restore, were gone a day after their save. A cache of `main` is visible to
every branch, one of `release/next` only to `release/next` and to pull requests against it, so the release pull request
does not see it.

Sizes of one generation, rounded, as GitHub counts its limit (1 GB = 1024 MB); measured on 2026-12-24, the estimated
rows are marked with `~`:

| Cache                                       | Saved by                         | Branch         | Size        |
| ------------------------------------------- | -------------------------------- | -------------- | ----------- |
| Rust `rust (test)`                          | `ci.yml` `rust`                  | `release/next` | 0.75 GB     |
| Rust `rust (macos-latest)`                  | `ci.yml` `rust-platform`         | `release/next` | 0.67 GB     |
| Rust `rust (windows-latest)`                | `ci.yml` `rust-platform`         | `release/next` | 1.01 GB     |
| Rust PDF export, Linux                      | `ci.yml` `pdf-export`            | `release/next` | 0.64 GB     |
| Rust PDF export, macOS                      | `ci.yml` `pdf-export`            | `release/next` | 0.53 GB     |
| Rust PDF export, Windows                    | `ci.yml` `pdf-export`            | `release/next` | 0.65 GB     |
| Rust start check, Linux                     | `ci.yml` `start-check`           | `release/next` | ~0.6 GB     |
| Rust iOS simulator                          | `ios.yml`                        | `release/next` | 0.75 GB     |
| Rust Android                                | `android.yml`                    | `release/next` | 0.50 GB     |
| Gradle                                      | `android.yml`                    | `release/next` | 0.71 GB     |
| pnpm store, Linux, macOS and Windows        | `ci.yml`, `ios.yml`, `android.yml` | `release/next` | 0.68 GB     |
| Downloaded crates, Linux, macOS and Windows | `release.yml` `build`            | `main`         | ~0.47 GB    |
| pnpm store of the site                      | `pages.yml` (deploy)             | `main`         | ~0.10 GB    |
| CodeQL (GitHub default setup)               | CodeQL                           | `main`         | 0.16 GB     |
| **Sum**                                     |                                  |                | **~8.2 GB** |

- A change of a lock file or of the toolchain adds a second generation until GitHub evicts the old one, which nothing
  reads any more.
- A push to `main` saves only the downloaded crates (`~/.cargo` registry and git, `cache-targets: "false"`): the next
  release compiles every dependency again, which makes it slower. It saves no pnpm store and no Gradle cache, so its
  jobs download those from the npm registry, Maven Central and the Gradle Plugin Portal; the latter two can refuse
  with `429` or a `5xx` status. The Android build therefore asks Google's mirror of Maven Central first, and when a
  repository still refuses it waits and runs again, at most 3 attempts in all
  ([android.md](android.md#gradle-cache-in-ci)); rerun the job by hand only when all attempts failed.
- `cache: pnpm` of `actions/setup-node` saves on every event, so no workflow uses it. `.github/actions/pnpm-cache`
  restores the store everywhere and saves it only on a push or manual run on `release/next`.
- `src/testing/workflow-caches.spec.ts` lists which workflow and event may save a cache. A new cache goes there and into
  this table. The current list: `gh cache list --limit 100`.

## Installer metadata

`bundle` in `tauri.conf.json` names the description, the publisher (GravionLabs), the copyright and the license
(`MIT OR Apache-2.0`); `src/testing/bundle-metadata.spec.ts` checks them.

The publisher is part of the Windows registry key that keeps the install folder, `Software\<publisher>\Nixe`.
Releases before #1638 used `Software\nixe\Nixe`. Upgrading from one of them:

- **NSIS (`setup.exe`, also through the updater):** `src-tauri/windows/installer-hooks.nsh` takes the folder over from
  the old key. Remove the hook only when no such installation is left.
- **MSI through MSI (also through the updater):** the upgrade code does not depend on the publisher, so the old
  installation is replaced. `src-tauri/windows/keep-install-dir.wxs` takes a folder the user chose over from the old key.
  Remove the fragment (and `bundle.windows.wix`) only when no such installation is left.
- **`setup.exe` run by hand over an MSI installation:** the installer's own search misses an MSI of an older release, so
  the hook uninstalls it (publisher `nixe`). As for any MSI, a silent install (`/S`) leaves it installed.

## Order of a release

A push to `main` (the merge of the release pull request) builds first and tags and publishes last (#1600, #2047):

1. `draft` (after `test`, `e2e` and `determine-version`): `GravionLabs/ci` `tauri/draft-release` creates the **draft** release
   of `v<version>`, without a git tag, or uses the draft of that version that exists. It writes no commit and no tag. A
   draft is visible only to people with write access: watchers are not notified, and
   `releases/latest/download/latest.json` still serves the previous release. For a version that is published already
   the job fails.
2. `build`, `extension`, `android`: build the commit of the run and upload the installers, the update packages with
   their `*.sig`, `latest.json`, the extension zips and the APK into the draft.
3. `checksums`: writes the SBOM (`sbom/generate`, `sbom.spdx.json`) and attaches it to the draft. It then downloads
   the draft assets and checks that every URL in `latest.json` points to `releases/download/v<version>/` of this
   release, a tag that does not exist yet ([updater.md](updater.md)), writes `SHA256SUMS` over the binaries and the
   SBOM (not `*.sig`, `latest.json`) with `scripts/release-checksums.sh`, checks it, uploads it and attests the files.
4. `publish-release`, only when all jobs before are green:
   - `scripts/check-release-assets.mts` reads the asset list of the draft (by its id) and its `latest.json` and fails
     the run when one of these is missing:
     - `latest.json` entries `darwin-aarch64`, `darwin-x86_64`, `linux-x86_64` and `windows-x86_64`, each with a
       signature, for this version, pointing at an attached file that has its `.sig` (the four build jobs write into the
       same `latest.json`, so one can drop the entry of another);
     - 2 dmg, `Nixe_aarch64.app.tar.gz` and `Nixe_x64.app.tar.gz` with `.sig`, setup.exe with `.sig`, msi with `.sig`
       (not for a pre-release, which builds NSIS only), AppImage with `.sig`, deb, rpm, the APK, the 2 extension zips,
       `sbom.spdx.json` and `SHA256SUMS`.
   - `GravionLabs/ci` `gh-release` with `expected-commit` (the commit that was built) writes `CHANGELOG.md`, pushes the
     changelog commit and the tag `v<version>` to `main` in **one atomic push**, gives the draft its title and the
     git-cliff notes (`cliff.toml`: each change once under its version; the `docs: update CHANGELOG.md` commit and the
     bodies of squash merges are no entries, #1601; `src-tauri/tests/it/changelog.rs` checks the file) and publishes
     it. When `main` has moved since the build, it fails before its first write and names both commits. It closes
     nothing and attaches no SBOM.
5. `close-issues` and `close-milestones` (#1861): run side by side, only after `publish-release` succeeded. The first
   runs `close-release-issues` of `GravionLabs/ci` for the issues delivered by the release pull request, the second
   `close-milestones` for the milestones that shipped. Both work with `GH_PAT`, so their `GITHUB_TOKEN` has no
   permission. A failure only warns: the release is out. Closing the issues can take long; its step stops after
   20 minutes with a warning, and the run stays green.

`src-tauri/tests/it/release_workflow.rs` fails when this order is lost.

### A failed release, and a version that is given up

When a job fails before `gh-release` has pushed, there is no changelog commit, no tag, no public release and no closed
issue for the version; only the draft stays.

- **Rerun the failed jobs** (*Re-run failed jobs*): they use the same draft and its files.
- **A later push to `main` with the same version** uses the same draft and deletes its old files first, as they were
  built from another commit. There is never a second draft of a version.
  Then do not rerun the older run any more: its jobs would upload files of the old commit into that draft.
- **`main` moved during the build:** `publish-release` fails and a rerun fails again. The run of the newer commit takes
  over the draft when it has the same version.
- **A version that is given up** (the next run computes another version, or the release is not wanted): nothing deletes
  its draft. Delete it by hand; it has no tag:

  ```sh
  gh release delete v<version> --repo GravionLabs/nixe
  ```

When `publish-release` fails after the push (the publishing itself failed), `main` has the changelog commit and the tag
and the release is still a draft: rerun the failed jobs, which completes it without a second commit. To give the version
up instead, delete the draft and the tag (`--cleanup-tag`) and revert the changelog commit.

### Repeating the closing by hand

Both actions are idempotent. `close-milestones` does not wait for `close-issues`: a milestone that still had an open
issue stays open (a notice in the run names the issues), so repeat it once they are closed. It never closes a
milestone for a pre-release version.

Rerun one job of the release run (it is possible while GitHub keeps the run, also when the job was green):

```sh
gh run view <run-id> --repo GravionLabs/nixe --json jobs --jq '.jobs[] | [.databaseId, .name] | @tsv'
gh run rerun --repo GravionLabs/nixe --job <job-id>
```

Without the run, start the script of the action from a checkout of `GravionLabs/ci` (tag `v1`) with a signed-in `gh`.
`DRY_RUN=true` in front only prints what it would close. `GITHUB_SHA` is the merge commit of the release pull request
on `main`:

```sh
GITHUB_REPOSITORY=GravionLabs/nixe GITHUB_SHA=<merge-commit> VERSION=<version> bash versioning/close-release-issues/close.sh
GITHUB_REPOSITORY=GravionLabs/nixe VERSION=<version> bash versioning/close-milestones/close.sh
```

## Roadmap

`pnpm roadmap` writes the milestone tables, the open Objectives and Epics and the status date of
[roadmap.md](roadmap.md) from GitHub, between its markers. Run it and commit the file:

- after a milestone is created, renumbered or closed,
- before a release.

`pnpm roadmap --check` writes nothing: it prints the difference and exits with 1 when the file is not up to date. The
status date does not count. No check of CI runs it, as it needs the GitHub API.

The script needs a signed-in `gh` and network access. A closed milestone without a version in the brackets of its title
or without a description is named, and the file is not written.

## Build provenance

The installers, the update packages, the extension zips, the APK, `sbom.spdx.json` and `SHA256SUMS` carry a build
provenance attestation (#1602): a signed statement that `release.yml` of this repository built or assembled the file
with exactly this content. `checksums` creates it with `actions/attest-build-provenance`, first for every file that
`SHA256SUMS` lists, then for `SHA256SUMS` itself; when that fails, the release stays a draft without a tag. `*.sig` and `latest.json`
are not attested. Only `checksums` gets `id-token: write` and `attestations: write`;
`src-tauri/tests/it/release_workflow.rs` checks it. Releases made before #1602 have no build provenance.

Check a downloaded file with the [GitHub CLI](https://cli.github.com/) (signed in with `gh auth login`):

```sh
gh attestation verify <file> --repo GravionLabs/nixe
```

It exits 0 when an attestation of this repository matches the content of the file. Add
`--signer-workflow GravionLabs/nixe/.github/workflows/release.yml` to accept only one signed by the release workflow.
This does not replace the code signature of the installers: the Windows and Linux installers are not signed.

The release build also signs the update packages and uploads `latest.json` for the in-app updater; see
[updater.md](updater.md).

## The check `ci` of the release pull request

`release/next` is checked by the runs of its pushes. The release pull request runs none of these jobs again
(it cannot read the build caches of `release/next`): its required check `ci` waits for the run of the same commit on
`release/next` and takes over the result. When that run is red or was cancelled, rerun it and then the `ci` job of the
pull request. When there is none, start the workflow CI by hand on `release/next` first. The installers are built for
this pull request only [with the label](#when-installers-are-built).

A push to `release/next` cancels no run (#2060): one run goes to its end and one waits, the newest, as GitHub keeps one
waiting run per group. A run by hand on `release/next` shares the group and waits too. A commit whose waiting run was
displaced is covered by the newer run, as a push runs every job; this holds only as long as a push selects nothing.
The job `ci` therefore waits 90 minutes. **A rerun of an older run displaces the waiting run of the newest commit**,
so rerun an older run only while no run waits.

## When the phone builds run

`ios.yml` and `android.yml` compile the app for the phones. They are advisory, and all repositories of the account share
the runners, so a pull request runs them only when it can break a phone by itself (#2052):

| When                                                                  | What                                              |
| --------------------------------------------------------------------- | ------------------------------------------------- |
| A push to `release/next` that changes the crate, `package.json`, the lockfile or the toolchain | both; it saves the caches that pull requests restore |
| A pull request that changes the phone part                            | the phone it concerns, on each of its pushes      |
| The label `build:mobile` on a pull request                            | both, once, for its present head                  |
| By hand: `gh workflow run ios.yml --ref <branch>` (or `android.yml`)  | that one                                          |

- The phone part is `src-tauri/gen/apple/`, `scripts/ios/`, `tauri.ios.conf.json` and `ios.yml` for the iPhone,
  `src-tauri/gen/android/`, `scripts/android/`, `tauri.android.conf.json` and `android.yml` for Android. Rust code and
  `Cargo.toml` count when a condition for a phone (`cfg(mobile)`, `target_os = "ios"`, `target_os = "android"`) is in the
  diff: in the changed lines or the three around them. The rule is in the job `changes` of `ci.yml`.
- A change deep inside such a block, or of shared code that does not compile for a phone, is found by the run after the
  merge. **Set the label when in doubt.** To build again after a push, remove it and set it again; that takes the triage
  role.
- A push to `release/next` cancels no run of `ios.yml` or `android.yml` (#2060): for each, one run goes to its end and
  one waits, the newest. A rerun of an older run displaces the waiting run of the newest commit. A pull request still
  cancels its older run.
- A red run after the merge turns `release/next` red: partition reads every check of the base, also one that is not
  required, and GitHub mails the person who merged. The fix is a pull request that changes the phone
  part or has the label.

## The start check of the built app

`ci` needs the job `start-check` of `ci.yml`: a debug build of the app on Linux opens `fixtures/vault`, shows its
`Index.md` and reports no CSP violation ([backend/tests.md](backend/tests.md#start-check-of-the-built-app), also how to
run it locally). It does not check the release bundle that `release.yml` builds, nor macOS or Windows.

## Back-merge of `main` into `release/next`

Every merge into `main` that is not the release pull request is followed by a back-merge of `main` into `release/next`:
a hotfix, a site or licence change, a `docs: update CHANGELOG.md` commit. `release/next` does not get these commits by
itself: the release pull request only merges `release/next` into `main`, so without the back-merge `release/next`
works on stale files (for example `CHANGELOG.md`, the licence files) until the next release.

Open the back-merge as a pull request from `main` into `release/next` and merge it with a **merge commit**. A squash
drops the ancestry and the release pull request conflicts again. Before merging, check the commit message GitHub
proposes: it must not hold the skip-CI marker of the changelog commits (`skip ci` in square brackets, also when it
only quotes a commit title), else no check runs on `release/next` and the release pull request is not updated.

Check that `release/next` holds all of `main`; the command exits 0 when it does and 1 when a commit of `main` is missing:

```sh
git fetch origin main release/next
git merge-base --is-ancestor origin/main origin/release/next
```

## iOS

The iPhone app is not part of this workflow. Its builds go to TestFlight by the manual `testflight.yml`, and
they are signed with the App Store Connect key and the team id, not with the Developer ID certificate above:
the Developer ID Application certificate cannot sign iOS. The secrets of that workflow are listed in
[ios.md](ios.md#owners-setup-at-apple-in-order).

## Android APK

The `android` job of `release.yml` builds the release APK for arm64 (`pnpm tauri android build --apk --target aarch64
--ci`, JDK 17, NDK 29.0.14206865) with the version of the release, which also sets the version code
([android.md](android.md#release-build)), and names it `Nixe_<version>_android_arm64.apk`. It has the same `needs` as
`extension`; `checksums` and `publish-release` wait for it, so the APK is in `SHA256SUMS` and a release
is published only with it.

Only a push to `main` signs. The job then fails before the build when one of the secrets `ANDROID_KEYSTORE`,
`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` or the repository variable
`ANDROID_CERT_SHA256` is empty. Gradle always builds the APK unsigned. The step *Sign the APK* then runs `zipalign`
and `apksigner`, and it alone gets the secrets ([android.md](android.md#signing)). After it,
`apksigner verify --print-certs` (build-tools 36.0.0) must show exactly one signer with the SHA-256 of
`ANDROID_CERT_SHA256`; only then is the APK uploaded to the draft release.
Other runs build the APK unsigned, get no secret and keep it as an artifact of the run. The
secrets, how they are made and why the key cannot be rotated: [Android signing](#android-signing).

## Browser extension

The `extension` job of `release.yml` builds `extension/` with the version of the app and zips one package per browser:
`nixe-extension-chromium-<version>.zip` and `nixe-extension-firefox-<version>.zip` (`manifest.json` at the root of the
archive). A push to `main` attaches them to the release before `SHA256SUMS` is written; other runs keep them as artifacts.
The manifest holds the numeric version only (`1.2.0` for `1.2.0-rc.1`); Chromium shows the full one as
`version_name`. The pull request checks (`ci.yml`) build and test the extension too.

The store upload is manual; no store credentials are in CI:

1. Download both zips from the published release.
2. Chrome Web Store: in the [developer dashboard](https://chrome.google.com/webstore/devconsole), upload the Chromium
   zip as a new package of the item and submit it for review.
3. Firefox: on [addons.mozilla.org](https://addons.mozilla.org/developers/), upload the Firefox zip as a new version of
   the add-on. The background script is bundled, so attach the source code (the release tag) when asked.
4. After the first upload, enter the extension IDs of the stores in `src-tauri/src/native_host.rs`
   ([links.md](links.md#browser-extension-host)).

## Third-party notices

`pnpm build` runs `scripts/third-party-notices.mts` before `ng build`, so every bundle carries
`third-party-notices.txt`; *Settings → About → Licenses* shows it. It lists the production npm dependencies and the
Rust crates that the app links, each with its license and authors, and the license and notice files of the packages
(with the vendored libgit2, OpenSSL and D-Bus). A package without such a file is named under the standard text of its
license (`scripts/licenses/`); the script fails for a license without one. A Tauri build lists only the crates of its
target (`TAURI_ENV_TARGET_TRIPLE`). The script needs `pnpm install` and cargo; the file is not committed. The dev server does not generate it, so
the dialog says that the build has none; `node scripts/third-party-notices.mts` writes it by hand.

## Signing environment

The keys that sign (`APPLE_*`, `TAURI_SIGNING_*`, `ANDROID_*`, `IOS_*`) are secrets of the GitHub environment `signing`,
not of the repository (#1914). A repository secret reaches a run by hand on any branch with the code of that branch; a
secret of the environment reaches only a job that names it, and GitHub refuses such a job on a ref that is not admitted.

| Admitted branch | Why                                                                                       |
| --------------- | ----------------------------------------------------------------------------------------- |
| `main`          | the release (`build` and `android` of `release.yml`) and TestFlight (`upload`)            |
| `release/next`  | TestFlight of a pre-release, started by hand (`upload` of `testflight.yml`)               |

`build` and `android` name the environment only on a push to `main`; a pull request or a run by hand names none, builds
unsigned and says so in a notice. `ANDROID_CERT_SHA256` is public and stays a variable of the repository.

Renew a key with `gh secret set <NAME> --env signing --repo GravionLabs/nixe`: it asks for the value; for a value with
line breaks (the `.p8` files) add `< file`. Never set it without `--env signing`: that makes a repository secret, which every
branch can read, and the one of the environment wins without a word. Check with `gh secret list --repo GravionLabs/nixe`
that no signing key is listed there.

### Moving the keys into the environment

The order keeps every release in between signed: while a name is missing in the environment, a job that names it still
reads the repository secret.

1. The environment exists and admits the two branches.
2. Set every signing key in the environment; compare the names with `gh secret list --env signing --repo GravionLabs/nixe`.
3. The workflows that name the environment are on `main` and `release/next`.
4. A release from `main` and a TestFlight run are signed as before.
5. Delete the repository secrets of the same names (`gh secret delete <NAME> --repo GravionLabs/nixe`), then run
   TestFlight once more: it now signs from the environment alone.

## macOS signing and notarization

Only the `build` job of a push to `main` gets the Apple secrets. Tauri signs with the hardened runtime, notarizes
through the App Store Connect API and staples the ticket; a verify step then runs `codesign --verify --deep --strict`,
`stapler validate` and `spctl -a -vv`. If one of the six secrets is missing, the release build fails and nothing is
published. Nixe has no sidecars (`externalBin`) and needs no entitlements.

| Secret                       | Content                                             |
| ---------------------------- | --------------------------------------------------- |
| `APPLE_CERTIFICATE`          | Developer ID Application certificate (.p12), base64 |
| `APPLE_CERTIFICATE_PASSWORD` | password of the .p12                                |
| `APPLE_SIGNING_IDENTITY`     | e.g. `Developer ID Application: <Team> (<TEAMID>)`  |
| `APPLE_API_ISSUER`           | App Store Connect issuer ID                         |
| `APPLE_API_KEY`              | App Store Connect API key ID                        |
| `APPLE_API_KEY_CONTENT`      | content of the `AuthKey_<ID>.p8` file               |

The certificate and the API key are the team-wide ones shared with poimen (GravionLabs/poimen#791); no per-app
certificate or provisioning profile is created.

### Rotating

1. Create the new Developer ID Application certificate or API key (developer.apple.com, App Store Connect), once for
   the team.
2. Update the six secrets in every GravionLabs repository that signs (`gh secret set <NAME> --repo GravionLabs/<repo>`, here
   with `--env signing`, values from the password manager, never from the shell history).
3. Revoke the old certificate or key after a release from `main` with the new values has passed the verify step.

## Android signing

The release APK is signed with one key of its own (alias `nixe-release`, RSA 4096, valid 30 years). The `android` job
of `release.yml` (#1530) reads it from these secrets and the variable; like the Apple secrets, only a push to `main`
gets them.

| Name                        | Kind     | Content                                                                    |
| --------------------------- | -------- | -------------------------------------------------------------------------- |
| `ANDROID_KEYSTORE`          | secret   | the keystore (`release.jks`, PKCS12), base64                               |
| `ANDROID_KEYSTORE_PASSWORD` | secret   | password of the keystore                                                   |
| `ANDROID_KEY_ALIAS`         | secret   | `nixe-release`                                                             |
| `ANDROID_KEY_PASSWORD`      | secret   | password of the key: the same as the keystore's (PKCS12 has one for both)  |
| `ANDROID_CERT_SHA256`       | variable | SHA-256 of the signing certificate, lower-case hex without colons (public) |

`scripts/android/keystore-wizard.sh` creates them: it generates the key in a temporary directory (mode 0700), stores
the keystore, the password and the fingerprint in 1Password (vault `Dev`, item *Nixe Android release keystore
(date)*; `OP_VAULT` names another vault, without the 1Password CLI it asks for a backup by hand), reads the keystore
back to compare it, then sets the secrets through stdin and deletes the keystore. No secret value is on a command
line or in `.env`. Run it from the repository root: `bash scripts/android/keystore-wizard.sh`. The fingerprint of the
current key is in [android.md](android.md#verify-the-apk).

### Backup and rotation

The 1Password item is the only copy outside GitHub, and GitHub secrets cannot be read back. A lost key means no
update installs over the installed app. An APK key cannot be rotated: Android installs an update only when it is
signed with the same key, so a new key means every user uninstalls Nixe and installs the new APK (unsynced vault
changes on the phone are lost). The wizard asks before it replaces an existing `ANDROID_KEYSTORE`; replace it only
when the key has leaked, then update the fingerprint in [android.md](android.md#verify-the-apk).
