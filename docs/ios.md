# iOS toolchain

Nixe on an iPhone.

## Vaults

A vault on the iPhone is a folder in the Documents folder of the app, visible in the Files app under "On My iPhone > Nixe" (#1249).

- iOS has no folder picker (`open({ directory: true })` answers `FolderPickerNotImplemented`), so `Open folder`, `New vault`, `Add folder to workspace` and `Export folder as site` are not offered (`isIos` in `core/appearance/appearance-core.ts`).
- `Clone vault` asks for the URL only; the core clones into `<Documents>/<repository name>`.
- The start page offers `Clone vault`, `Open file` and the vaults in Documents (`device_vaults`). While they are listed it shows a skeleton; without one it names `Clone vault` as the next step, and a failed listing shows the error with `Retry`.
- The app starts with the last vault, else with the start page.
- iOS may move the app container with an update. A remembered vault below an old `Documents` folder is looked for below the current one (`relocate_vault`); the recent vaults and the tabs of the vault follow.
- A vault outside the app folder (iCloud Drive) needs native code ([ADR 0004](adr/0004-tauri-on-ios-go-git2-for-git-sync-native-swift-only-for-file-access-outside-the-sandbox.md)).

## Setup

1. Install Xcode from the App Store, then `sudo xcode-select -s /Applications/Xcode.app` and `sudo xcodebuild -license accept`.
2. Install the iOS Simulator runtime (about 8 GB, do not wrap in `timeout`): `xcodebuild -downloadPlatform iOS` (Xcode > Settings > Components). Without it `tauri ios build` fails with "Xcode Simulator SDK ... is not installed".
3. Rust targets: `rustup target add aarch64-apple-ios aarch64-apple-ios-sim`
4. Tools: `brew install cocoapods xcodegen`
5. `pnpm install`
6. `pnpm tauri ios init` (generates `src-tauri/gen/apple`, committed).

## Run

- Simulator (verified, iOS 27.2 runtime): `pnpm tauri ios dev` archives with signing and fails on a Mac without a development team ("Signing ... requires a development team"). Without a team use: `pnpm run start:tauri` in one terminal, then `pnpm tauri ios build --debug --target aarch64-sim --ci`, `xcrun simctl boot <udid>`, `xcrun simctl install booted src-tauri/gen/apple/build/arm64-sim/Nixe.app`, `xcrun simctl launch booted dev.nixe.app`.
- Real iPhone: enable Developer Mode (Settings > Privacy & Security), connect via USB and trust the Mac. Export your team id as the `APPLE_DEVELOPMENT_TEAM` environment variable (never write it into a file of the repository; the committed Xcode project and `project.yml` have no team, and `pnpm tauri ios init` with the variable set does not write it into any tracked file), then `pnpm tauri ios dev --host` and pick the device. Xcode must be signed in to the Apple ID (Xcode > Settings > Accounts, personal team).
- A device reaches the dev server over the LAN only with `NSLocalNetworkUsageDescription` in `Info.plist` (set in `project.yml` and `nixe_iOS/Info.plist`); without it iOS blocks the connection and the app shows a network error. Only dev builds need it.
- The device must stay unlocked during the build; the device is a positional argument: `pnpm tauri ios dev "<device name>" --host`.
- `--host` makes Tauri set `TAURI_DEV_HOST` to the Mac's LAN IP; `pnpm run start:tauri` binds `ng serve` to it, so the phone must be on the same network.

## Which parts exist in which build

- The own-location commands (`locations_*`) are registered only under `cfg(any(debug_assertions, mobile))`: debug builds on every platform and all iOS builds (including release). A desktop release build does not register them. Check with `cargo check --release --manifest-path src-tauri/Cargo.toml`.

## Desktop-only code

Behind `#[cfg(desktop)]` in `src-tauri/src/lib.rs`: `tauri-plugin-single-instance`, native menu (`menu.rs`), stdin capture, the command line (`cli*`) with the daily note (`daily.rs`) and the commands of `nixe export` (`take_pending_export`, `finish_export`, `report_export_note`; the frontend does not call them on a mobile system). `moment.rs`, the date format that daily notes and bases share, builds on every platform. `cli_install` stays `macos` only. The frontend menu/drag-drop listeners are desktop integrations. On iOS they threw and blocked the first document from opening, so `initDesktopIntegration` in `core/shell/app-events.service.ts` wraps them in a try/catch and opens the pending file regardless (verified on a device).

## Share extension

The target `ShareExtension` (`src-tauri/gen/apple/ShareExtension/`, in `project.yml` and the
committed `nixe.xcodeproj`) is embedded in the app and adds "Nixe" to the share sheet for one web
URL. App and extension share the app group `group.dev.nixe.app` (`nixe_iOS.entitlements`,
`ShareExtension.entitlements`); the owner registered it. Xcode's automatic signing with
`APPLE_DEVELOPMENT_TEAM` creates the App ID `dev.nixe.app.share` and the development profiles of
both targets; the team id stays out of the repository. Keep `CFBundleVersion` and
`CFBundleShortVersionString` of `ShareExtension/Info.plist` equal to those of the app. What the
extension writes and how the app reads it: `docs/links.md`, "Share from iOS". A test
(`links::share`, `the_xcode_project_agrees_with_the_core`) keeps the app group, the folder and the
version of the Swift code, `main.mm` and the entitlements equal to the core.

The link note code (`links::note`, `KnownUrls`, `links::share`) builds for iOS; fetching and
archiving a page (`links::clip_with`, the archive queue) stay desktop only.

## Upload rules of App Store Connect

`src-tauri/tests/ios_bundle.rs` (`cargo test`, also on Linux) checks them:

- No PNG of `AppIcon.appiconset` has an alpha channel. They are `src-tauri/icons/icon-source.svg`
  without the rounded corners (`rx`) of its background, saved as RGB: iOS rounds the corners
  itself. `pnpm tauri icon` writes rounded RGBA files again; do not commit those.
- App and extension each have a `PrivacyInfo.xcprivacy`: no tracking, no collected data. The app
  declares file timestamps (`C617.1`) and system boot time (`35F9.1`), the extension no
  required-reason API. Code that starts to use one adds it to the manifest of its target.
- `ITSAppUsesNonExemptEncryption` is `false`: Nixe uses only standard encryption (TLS, Git over
  HTTPS).
- App and extension have the same `CFBundleShortVersionString` and `CFBundleVersion`.

## Scripts for TestFlight

`scripts/ios/` takes the app from the sources to an IPA for App Store Connect. The scripts upload
nothing; `src/testing/ios-release-scripts.spec.ts` (`pnpm test`) runs them with stubs of the Apple tools.

1. `node scripts/ios/set-version.mjs <semver> <build>` writes the version into the `Info.plist` of
   the app and of the extension and into `tauri.conf.json` (`bundle.iOS.bundleVersion`, and `version`,
   which Tauri writes over the one of the app). A pre-release label is cut off (`1.30.0-beta.4`
   becomes `1.30.0`). Do not commit the result.
2. `pnpm tauri ios build --archive-only --no-sign --ci` archives without signing.
3. `scripts/ios/export.sh <xcarchive> <out>` signs the extension and then the app ad hoc with their
   committed entitlements, so that the export sees them, and runs `xcodebuild -exportArchive`, which
   signs with Apple's cloud-managed certificate. It then checks in the IPA that both bundles have
   `group.dev.nixe.app` and the same version. `<out>` must hold no IPA yet. The export options come
   from `scripts/ios/export-options.mjs <team id> <file>`.

`export.sh` reads its secrets from the environment and writes them only to a temporary folder that it
removes. The output of the Apple tools is shown only after a failure, without these values and the
archive path.

| Variable              | Content                              |
| --------------------- | ------------------------------------ |
| `IOS_ASC_KEY_ID`      | ID of the App Store Connect key      |
| `IOS_ASC_ISSUER_ID`   | issuer ID of the key                 |
| `IOS_ASC_KEY_CONTENT` | content of the `AuthKey_<ID>.p8` file |
| `APPLE_TEAM_ID`       | Apple team id                        |

## TestFlight workflow

`.github/workflows/testflight.yml` is started by hand (Actions > TestFlight > Run workflow) on `main` or
`release/next`. GitHub offers the start only once the file is on `main`.

- `version` and `archive` need no secrets: the version comes from GitVersion, the build number is the run number, and
  the unsigned archive is kept for 7 days as the artifact `nixe-ios-archive`. A pull request that changes the
  workflow, `scripts/ios/` or `src-tauri/gen/apple/` runs only these two, as does a manual run on another branch.
- `upload` signs, exports and uploads with `altool`. It needs the four variables above as repository secrets and
  first fails with the names of the missing ones. The macOS secrets of `release.yml` are not used.

A re-run keeps its build number, and App Store Connect takes each number once: re-run only a failed upload, else
start a new run. `src/testing/testflight-workflow.spec.ts` fails when another job or event could read a secret.

## Checks

- `cd src-tauri && cargo test` and `pnpm test` (desktop)
- `cargo check --target aarch64-apple-ios-sim` (iOS compiles)
- CI: `.github/workflows/ios.yml` builds the unsigned debug app for the simulator on a macOS runner, fails without `PlugIns/ShareExtension.appex`, starts `dev.nixe.app`, fails when it is not running 20 s later and uploads a screenshot (artifact `ios-simulator-screenshot`). It runs on pull requests into `main` and `release/**` that change `src-tauri/**`, `package.json`, `pnpm-lock.yaml`, `rust-toolchain.toml` or the workflow, and by hand. It is advisory (not a required check) and uses no secret.

## Measurements

- Debug simulator build (warm Rust cache, frontend build included): about 53 s; cold Rust build about 3 min.
- `Nixe.app` debug, simulator: 96 MB.
