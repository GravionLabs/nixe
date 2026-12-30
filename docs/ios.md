# iOS

Nixe on an iPhone: how to install the app, what happens at the first start, how it syncs, what it
cannot do yet compared with the desktop app, how the build and the CI work, and what the owner
sets up at Apple. The results of the iOS spikes are in [ADR 0004](adr/0004-tauri-on-ios-go-git2-for-git-sync-native-swift-only-for-file-access-outside-the-sandbox.md).

## Install

The app reaches testers through TestFlight:

1. The owner starts the TestFlight workflow (see [TestFlight workflow](#testflight-workflow)); the build appears in App Store Connect after processing.
2. A tester installs the TestFlight app from the App Store and accepts the invitation to Nixe.

## First start

- The start page offers `Clone vault`, `Open file` and the vaults in Documents (`device_vaults`). While they are listed it shows a skeleton; without one it names `Clone vault` as the next step, and a failed listing shows the error with `Retry`.
- `Clone vault` asks for the repository URL only; the core clones into `<Documents>/<repository name>`. A private repository needs a sign-in to GitHub first. On iOS the sign-in is the one-time code of the device flow; the app puts the code on the clipboard before Safari opens, so it is only pasted there ([#2198](https://github.com/GravionLabs/nixe/issues/2198)). The token goes into the Keychain ([architecture](architecture.md#cross-cutting-concerns)): a generic password of the service `dev.nixe.app.git`, one per host, in the access group `group.dev.nixe.app` (the app group of app and share extension) and readable after the first unlock (`kSecAttrAccessibleAfterFirstUnlock`), so it survives an update of the app and a sync while the device is locked ([#1457](https://github.com/GravionLabs/nixe/issues/1457)). A token stored by a build before that (default access group of the app, readable only while unlocked) is moved into the app group on its first read; a failed move keeps it where it was.
- The app starts with the last vault, else with the start page.
- A vault is a folder in the Documents folder of the app, visible in the Files app under "On My iPhone > Nixe" ([#1249](https://github.com/GravionLabs/nixe/issues/1249)).
- iOS may move the app container with an update. A remembered vault below an old `Documents` folder is looked for below the current one (`relocate_vault`); the recent vaults and the tabs of the vault follow.

## Platform

`app.config.ts` provides `providePlatform()`, so `data-platform` on the root element (read with
`getHxPlatform()`) is `ios` on the iPhone and on the iPad. The iPad's WKWebView names a Mac, so
`detectAppOs()` (`core/appearance/app-os.ts`) and `detectPlatform()` take a Mac user agent with more
than one touch point for an iPad. Not yet checked on an iPad.

On iOS the status bar is not rendered.

## Views

The drawer switches between the files, the search, the bookmarks, the tasks, the tags and the bases of a vault, and
in a vault under Git also *Git* (commit, discard, review) and the note history. Every other command is in
the command palette, which the *…* menu of the note bar opens
([frontend/README.md](frontend/README.md#phone-layout)).

## Note bar

The bar floating over the end of the note holds back, the view modes (reading, live preview, source),
*Aa* (zoom), the note sheet, the tab count and *…*. It has one row on a phone 360 px wide or wider, and
every button is at least 44 px in both directions. On a narrower screen it wraps into a second row, so no
button is cut off.

*Find in note or PDF* of the *…* menu searches what the tab shows (#1870): in the live preview and the
source view it opens the search panel of the editor with the focus in its field, in the reading view and
in a PDF their find bar. The panel of the editor lies above the note, away from the keyboard, and its
fields and buttons have the sizes of the phone (text of 16px, so iOS does not zoom into a field).

## Tabs

The phone has no tab bar, but opening a note adds a tab and typing keeps it, as on the desktop. The
note bar shows the number of open tabs in a small square, as the tab switcher of a phone browser does;
a tap opens the tab overview, a sheet from the bottom (`features/tab-overview/`, #1667). It lists every
open tab with its title and its type (note, settings, book, image, …); the shown one is marked.

- A tap on a tab shows it and closes the sheet.
- The close action of a tab closes it once its text is written.
- *Close all* writes the text of every tab first, then closes them all and leaves one empty tab (the
  start screen). A tab whose text cannot be written (a failed write, a conflict) stays open, and a
  message says how many stayed.

Its close button or a tap beside it closes the sheet. The app keeps up to 50 tabs; at that limit, opening a note or a
view closes the tab shown longest ago that has no unsaved text
([state-management.md](frontend/state-management.md), #1622).

## Sync

In a vault with a Git repository the top bar shows the sync state as an icon: up to date, syncing,
local changes, conflict (a conflict copy is in the vault) or sync failed. A tap opens a sheet with the
state, the last sync of this session, *Sync now* and the notes the last sync changed; a tap on one opens
it. While the state is *Conflict*, the sheet lists every conflict by the path of the original, also of a
file that is no note or lies in a dot folder such as `.nixe/config.json`: *Keep this version* (the
original stays, the copy goes to `.trash/`), *Keep the other version* (the copy's content replaces the
original) and, for a note, *Open*, which shows it with the conflict bar and its merge. Without a stored token the sheet leads to the sync settings. The drawer has a *Sync* row with
the result of the last sync as its value too. Sync also runs when the app comes to the front and when it goes to the background
([vault-git.md](vault-git.md#sync-on-ios), `AutoSyncService`):

- A vault opens, or the app becomes visible: a sync starts after 5 s without input (`autoSyncOnFocus`).
- The app is hidden: the open notes are always saved, also with sync on quit or automatic sync off
  and in a vault without Git; then one sync starts at once (`autoSyncOnQuit`).
- Conflicts show as on the desktop: the remote version stays in the note and the local one is written next to it as a conflict copy.

There is **no guaranteed background sync**. iOS gives a background app little time and may suspend it
in the middle of a sync; no extra background time is asked for. The sync of the next open takes it up.
Changes made on the phone reach the remote with the next sync that completes.

Each read of the token logs where it came from: `read from the app group`, `read from an earlier build,
moved to the app group` (or `not moved`) or none stored. When GitHub rejects the token, it is deleted in
every access group and the next sync leads to *Sign in to GitHub*
([vault-git.md](vault-git.md#a-token-the-server-rejects), #1492).

## Settings

The settings fill the screen in one column: first the grouped list of pages (large title, with the search
above it), a tap opens a page over the full width. Back in the top bar, or a swipe from the left edge,
returns to the list; back on the list closes the settings and the note shows again. The top bar names the
open page
([frontend/README.md](frontend/README.md#phone-layout)).

## Log file

Nixe writes `nixe.log` to `Library/Caches/dev.nixe.app/logs` in the app container, with the levels,
the rotation (at most 8 MB) and the content rules of the desktop ([logging.md](backend/logging.md)).
It is not in the `Documents` folder, so the Files app does not show it and it is in no vault.
iOS leaves `Library/Caches` out of its backups and may empty it when the device runs out of space;
uninstalling the app removes it. Settings → General → About shows it and copies its end. A debug build also writes the
lines to the system log. On the simulator read the file with

```sh
cat "$(xcrun simctl get_app_container booted dev.nixe.app data)/Library/Caches/dev.nixe.app/logs/nixe.log"
```

## Photos

*Photo to inbox*, the camera of the top bar, takes a photo or picks several from the library and writes them into
the inbox of the vault ([capture.md](capture.md#photos-from-the-phone)). The camera needs
`NSCameraUsageDescription` (set in `project.yml` and `nixe_iOS/Info.plist`); without it iOS ends the
app. iOS normally hands a picked photo to the app as JPEG; whether a HEIC can arrive is to be checked
on a TestFlight build.

### Document scanner

*Scan document* (#1399, [capture.md](capture.md#photos-from-the-phone)) shows the document camera of
VisionKit (`VNDocumentCameraViewController`). It is Swift, because VisionKit has no Rust binding and the
Swift compiler checks the calls (ADR 0004, amendment of 2026-12-30): `Sources/nixe/DocumentScanner.swift`
in the app target, listed by hand in the committed `nixe.xcodeproj` (xcodegen does not reproduce that
project unchanged). It exports one C function, `nixe_scan_document(context, done)`, which the command
`scan_document` (`src-tauri/src/document_scanner.rs`, iOS only) calls. Swift presents the camera over
the top view controller and calls `done` exactly once: with a new temporary folder holding the pages as
`01.png`, `02.png`, … and their count, with `0` for a cancel, or with the reason and `-1` for a failure
(no document camera, the camera open already, a page not written). PNG keeps the page lossless, so the
inbox conversion compresses it only once. The core saves each page with `save_to_inbox` as
`Scan YYYYMMDDHHmmss – Seite 01.png`, which the conversion writes as `….jpg`, and removes the folder
afterwards, also after a failure. Only one page is in memory at a time. The camera uses
`NSCameraUsageDescription` too. Not covered: text recognition, scans from the share sheet, and an entry
in the native photo menu of iOS, which cannot be extended.

## File tree

A long press (half a second) on an entry of the file tree opens its menu, the one a right click opens
on the desktop: rename, delete, folder role and the rest (`features/sidebar/long-press.ts`). WKWebView sends no
`contextmenu` for a long press, so the app times it itself.
A finger does not drag rows: **Move to…** in the menu moves a file or folder, with a folder chooser
([editor.md](frontend/editor.md#creating-renaming-and-deleting-notes)).

## Desktop-only views and actions

The phone does not have these; [Views](#views) says where the other views are.

- **Graph and local graph.**
- **Mind maps**: of a note, a folder's note and a search.
- **Scripts, Skills and the terminal panel.** The iOS build has no script commands and buttons
  ([agent-scripts.md](agent-scripts.md), [vault-skills.md](vault-skills.md)).
- **Related notes.** The note sheet has the outline, the links and the properties of the desktop's right
  panel only; *Toggle related notes panel* in the command palette shows nothing.
- **Views of plugins** ([plugins.md](plugins.md#views)).
- **Splits**: *Split tab to the right*, *Merge the split panes* and *Focus the other pane*.

## Limits against the desktop app

- **No PDF tab** ([ADR 0013](adr/0013-pdf-tab-pdfjs-sandbox-and-storage.md#platforms)). A PDF goes to the system opener ([pdf.md](frontend/pdf.md)); whether that opens a file of the vault on iOS is not checked on a device.
- **No folder picker.** iOS has none (`open({ directory: true })` answers `FolderPickerNotImplemented`), so `Open folder`, `New vault`, `Add folder to workspace` and `Export folder as site` are not offered (`isMobileOs` in `core/appearance/appearance-core.ts`).
- **Vaults only in the app's Documents folder.** A vault in iCloud Drive or in the folder of another app needs native code ([ADR 0004](adr/0004-tauri-on-ios-go-git2-for-git-sync-native-swift-only-for-file-access-outside-the-sandbox.md)); it is not there yet.
- **No link archive.** A saved link keeps its note and its reader text ([links.md](links.md#share-from-ios)); the screenshot, PDF and HTML copies of a page need the desktop.
- **No guaranteed background sync** (see [Sync](#sync)).
- **No tab bar.** The tab count of the note bar opens the tab overview instead ([Tabs](#tabs)).

## Setup

1. Install Xcode 27 (CI pins 27.2, [TestFlight workflow](#testflight-workflow)), then `sudo xcode-select -s /Applications/Xcode.app` and `sudo xcodebuild -license accept`. Add the Rust component `llvm-tools` (`rustup component add llvm-tools`): swift-rs 1.0.9 makes the `@_cdecl` symbols of the Swift plugins global again with its `llvm-objcopy`; without it the Rust link fails (`_init_plugin_dialog`, `_register_plugin`, … undefined). The hint of swift-rs is a `cargo:warning` that cargo hides for registry crates. After installing `llvm-tools` or changing the Xcode, the build scripts of swift-rs do not run again: run `cargo clean -p tauri -p tauri-plugin-dialog -p tauri-plugin-opener` (in `src-tauri`, with the iOS target) before the next build.
2. Install the iOS Simulator runtime (about 8 GB, do not wrap in `timeout`): `xcodebuild -downloadPlatform iOS` (Xcode > Settings > Components). Without it `tauri ios build` fails with "Xcode Simulator SDK ... is not installed".
3. Rust targets: `rustup target add aarch64-apple-ios aarch64-apple-ios-sim`
4. Tools: `brew install cocoapods xcodegen`
5. `pnpm install`
6. `pnpm tauri ios init` (generates `src-tauri/gen/apple`, committed).

## Run

- Simulator (verified, iOS 27.2 runtime): `pnpm tauri ios dev` archives with signing and fails on a Mac without a development team ("Signing ... requires a development team"). Without a team use: `pnpm run start:tauri` in one terminal, then `pnpm tauri ios build --debug --target aarch64-sim --ci`, `xcrun simctl boot <udid>`, `xcrun simctl install booted src-tauri/gen/apple/build/arm64-sim/Nixe.app`, `xcrun simctl launch booted dev.nixe.app`.
- Real iPhone: enable Developer Mode (Settings > Privacy & Security), connect via USB and trust the Mac. Export your team id as the `APPLE_DEVELOPMENT_TEAM` environment variable (never write it into a file of the repository; the committed Xcode project and `project.yml` have no team, and `pnpm tauri ios init` with the variable set does not write it into any tracked file), then `pnpm tauri ios dev --host` and pick the device. Xcode must be signed in to the Apple ID (Xcode > Settings > Accounts, personal team).
- A device reaches the dev server over the LAN only with `NSLocalNetworkUsageDescription` in `Info.plist` (set in `project.yml` and `nixe_iOS/Info.plist`); without it iOS blocks the connection and the app shows a network error. The release build keeps it too: a Git server on the LAN (self-hosted) needs Local Network access as well, so the text names Git servers in the local network (#1626).
- The device must stay unlocked during the build; the device is a positional argument: `pnpm tauri ios dev "<device name>" --host`.
- `--host` makes Tauri set `TAURI_DEV_HOST` to the Mac's LAN IP; `pnpm run start:tauri` binds `ng serve` to it, so the phone must be on the same network.

## Which parts exist in which build

- Debug and release builds register the same commands, the own locations (`locations_*`) among them (`commands/mod.rs`). Only the desktop-only code below differs between the systems.

## Desktop-only code

Behind `#[cfg(desktop)]` in `src-tauri/src/lib.rs`: `tauri-plugin-single-instance`, native menu (`menu.rs`), stdin capture, the command line (`cli*`) with the daily note (`daily.rs`) and the commands of `nixe export` (`take_pending_export`, `finish_export`, `report_export_note`; the frontend does not call them on a mobile system). `moment.rs`, the date format that daily notes and bases share, builds on every platform. `cli_install` stays `macos` only. The frontend menu/drag-drop listeners are desktop integrations. On iOS they threw and blocked the first document from opening, so `initDesktopIntegration` in `core/shell/app-events.service.ts` wraps them in a try/catch and opens the pending file regardless (verified on a device).

## Share extension

The target `ShareExtension` (`src-tauri/gen/apple/ShareExtension/`, in `project.yml` and the
committed `nixe.xcodeproj`) is embedded in the app and adds "Nixe" to the share sheet for one web
URL or up to 20 images (#1398); the app puts the images shrunk into the inbox. App and extension share the app group `group.dev.nixe.app` (`nixe_iOS.entitlements`,
`ShareExtension.entitlements`); the owner registered it. Xcode's automatic signing with
`APPLE_DEVELOPMENT_TEAM` creates the App ID `dev.nixe.app.share` and the development profiles of
both targets; the team id stays out of the repository. Keep `CFBundleVersion` and
`CFBundleShortVersionString` of `ShareExtension/Info.plist` equal to those of the app. What the
extension writes and how the app reads it: [links.md](links.md), "Share from iOS". A test
(`links::share`, `the_xcode_project_agrees_with_the_core`) keeps the app group, the folder and the
version of the Swift code, `main.mm` and the entitlements equal to the core.

The link note code (`links::note`, `KnownUrls`, `links::share`) builds for iOS; fetching and
archiving a page (`links::clip_with`, the archive queue) stay desktop only.

## Upload rules of App Store Connect

`src-tauri/tests/it/ios_bundle.rs` (`cargo test`, also on Linux) checks them:

- No PNG of `AppIcon.appiconset` has an alpha channel. They are `src-tauri/icons/icon-source.svg`
  without the rounded corners (`rx`) of its background, saved as RGB: iOS rounds the corners
  itself. `pnpm tauri icon` writes rounded RGBA files again; do not commit those.
- App and extension each have a `PrivacyInfo.xcprivacy`: no tracking, no collected data. The app
  declares file timestamps (`C617.1`) and system boot time (`35F9.1`), the extension no
  required-reason API. Code that starts to use one adds it to the manifest of its target.
- `ITSAppUsesNonExemptEncryption` is `false`: Nixe uses only standard encryption (TLS, Git over
  HTTPS). The app bundles its own TLS (rustls, the OpenSSL of git2) instead of only Apple's, but uses
  it only for authentication and transport with standard algorithms, no own cryptography; that
  falls under the exemption. The owner confirmed this answer to the export compliance questions of
  App Store Connect on 2026-12-20 (#1626). France asks for its own declaration for apps with
  encryption: check it before France is in the availability of the app.
- The app and the extension target the iPhone only (`TARGETED_DEVICE_FAMILY` `1` in `project.yml`
  and four times in `nixe.xcodeproj/project.pbxproj`): the first App Store build ships without the
  iPad, which follows once it is checked. `pnpm tauri ios init` writes `1,2` again; keep `1`.
- Markdown files offer "Open in Nixe": the file association in `tauri.conf.json` has `contentTypes`
  (`net.daringfireball.markdown`, `public.plain-text`), which become `LSItemContentTypes` of
  `CFBundleDocumentTypes` in `nixe_iOS/Info.plist`; iOS matches document types by content type, not by extension.
- `NSLocalNetworkUsageDescription` names Git servers in the local network, not the dev server.
- App and extension have the same `CFBundleShortVersionString` and `CFBundleVersion`.

## Scripts for TestFlight

`scripts/ios/` takes the app from the sources to an IPA for App Store Connect. The scripts upload
nothing; `src/testing/ios-release-scripts.spec.ts` and `ios-keychain-script.spec.ts` (`pnpm test`) run them with stubs of the Apple tools.

1. `node scripts/ios/set-version.mjs <semver> <build>` writes the version into the `Info.plist` of
   the app and of the extension and into `tauri.conf.json` (`bundle.iOS.bundleVersion`, and `version`,
   which Tauri writes over the one of the app). A pre-release label is cut off (`1.30.0-beta.4`
   becomes `1.30.0`). Do not commit the result.
2. `pnpm tauri ios build --archive-only --no-sign --ci` archives without signing.
3. `scripts/ios/export.sh <xcarchive> <out>` signs the extension and then the app ad hoc with their
   committed entitlements, so that the export sees them, and runs `xcodebuild -exportArchive`, which
   signs with Apple's cloud-managed certificate. It then checks in the IPA that both bundles are
   signed for distribution (`codesign -dvv` shows an `Authority=` line that starts with
   `Apple Distribution`, as the cloud-managed certificate does too), have `group.dev.nixe.app` and the
   same version. A bundle signed ad hoc or for development fails with "<bundle> in the IPA is not
   signed for distribution" before the upload, which App Store Connect would reject with error 90035;
   the failure prints the `Authority=`, `TeamIdentifier=` and `Signature=` lines of that bundle, with
   the team id redacted, so the log of the run shows who signed it. `codesign --verify --deep --strict` must pass
   too: a signature that fails its own designated requirement gets the same error 90035 (one
   known cause is a letter with an accent in the name of the certificate, which the failure reports
   without the name; see [Re-signing](#re-signing-with-the-own-certificate)). `<out>` must hold no IPA yet. The
   export options come from `scripts/ios/export-options.mjs <team id> <file>`.
   After the check of the app it prints the entitlements the Keychain item of the token depends on:
   `application-identifier`, `keychain-access-groups` and `com.apple.security.application-groups` of
   `Nixe.app`, `(none)` for a missing one, with the team id redacted (#1457).

`export.sh` reads its secrets from the environment and writes them only to a temporary folder that it
removes. The output of the Apple tools is shown only after a failure, without these values and the
archive path.

### Re-signing with the own certificate

App Store Connect rejected the upload with error 90035 ("Invalid Signature. Code failed to satisfy
specified code requirement(s)", #1366). The name of the Apple Distribution certificate comes from the
account and has letters with an accent. codesign writes that name into the designated requirement of
the signature in another Unicode normalization (NFD) than the certificate holds (NFC), so the
signature fails its own requirement. With the cloud-managed certificate the private key stays at Apple
and nothing can be signed again, and the name at Apple stays as it is. So the owner made an own Apple
Distribution certificate and two App Store profiles ([Owner's setup](#owners-setup-at-apple-in-order)),
and the IPA is signed again after the export:

- `scripts/ios/keychain.sh create [<dir>]` (default `$RUNNER_TEMP/nixe-signing`) reads the four
  secrets `IOS_DISTRIBUTION_P12_BASE64`, `IOS_DISTRIBUTION_P12_PASSWORD`, `IOS_PROFILE_APP_BASE64` and
  `IOS_PROFILE_SHARE_BASE64` from the environment. It makes a keychain with a random password, imports
  the certificate for `/usr/bin/codesign` only, writes the profiles to files (mode 600) and prints
  `IOS_RESIGN_KEYCHAIN`, `IOS_PROFILE_APP` and `IOS_PROFILE_SHARE` as `KEY=value` lines for
  `$GITHUB_ENV`. `security import` takes the password of a `.p12` only as an argument, so openssl
  wraps the `.p12` again with the random password, both passwords read from the environment; no
  secret goes on a command line. `keychain.sh delete [<dir>]` removes the keychain and the files and
  succeeds when they are gone.
- With these three variables `export.sh` signs each bundle of the exported IPA again, the extension
  first, then the app (frameworks in a bundle before the bundle): the entitlements of the exported
  signature, the profile as `embedded.mobileprovision`, the identity of the keychain by its SHA-1 and
  the requirement `designated => anchor apple generic and certificate leaf[subject.OU] = "<team id>"
  and certificate 1[field.1.2.840.113635.100.6.2.1] /* exists */`, which names the team and not the
  certificate. `ditto` packs the IPA again, and the checks above run on it. Without the variables it
  signs nothing again. The name of the certificate is never shown.

## Owner's setup at Apple, in order

The owner does these steps once. Each step needs the access of the team of the Apple Developer Program.

1. **Team id.** Find the team id in the Apple Developer membership page. It is the value of `APPLE_TEAM_ID`; it stays out of the repository.
2. **App group and App IDs.** Register the app group `group.dev.nixe.app`, the App ID `dev.nixe.app` (the app) and `dev.nixe.app.share` (the share extension), with the app group enabled on both. Xcode's automatic signing with `APPLE_DEVELOPMENT_TEAM` creates the development profiles ([Share extension](#share-extension)).
3. **App record.** In App Store Connect create the app Nixe with the bundle id `dev.nixe.app`.
4. **API key.** In App Store Connect create an API key that may upload builds. Its ID is `IOS_ASC_KEY_ID`, the issuer ID shown on the same page is `IOS_ASC_ISSUER_ID`, and the content of the downloaded `AuthKey_<ID>.p8` file is `IOS_ASC_KEY_CONTENT`. Apple offers the file once; keep it in the password manager.
5. **Own distribution certificate and profiles.** Make an Apple Distribution certificate from an own
   key (CSR), export it with the intermediate certificate as a `.p12` in the legacy format
   (`openssl pkcs12 -export -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1`, which
   `security import` reads), and make two provisioning profiles of the type App Store Connect with it:
   "Nixe App Store" for `dev.nixe.app` and "Nixe Share App Store" for `dev.nixe.app.share`
   ([Re-signing](#re-signing-with-the-own-certificate)). The `.p12` (base64), its password and both
   profiles (base64, fields `IOS_PROFILE_NIXE_BASE64` and `IOS_PROFILE_NIXE_SHARE_BASE64`) go into the owner's 1Password item `Apple-App-Store-iOS (GravionLabs)`, which also holds the API key for all iOS apps. The certificate and
   the profiles run out after a year: renew them there, then set the four secrets again.
6. **Secrets.** Set the eight secrets of the table below in the environment `signing` of `GravionLabs/nixe` ([releasing.md](releasing.md#signing-environment)), with `gh secret set <NAME> --env signing --repo GravionLabs/nixe`, the values from the password manager and never from the shell history. The macOS secrets of `release.yml` are not used here ([releasing.md](releasing.md)).
7. **First run.** Start the TestFlight workflow by hand (see below). The `upload` job first fails with the names of the secrets that are missing.
8. **Testers.** In App Store Connect add the testers to the TestFlight group of the app; they install the build as in [Install](#install).

| Secret                | Content                              | Read by                                  |
| --------------------- | ------------------------------------ | ---------------------------------------- |
| `IOS_ASC_KEY_ID`      | ID of the App Store Connect key      | `upload` (`export.sh`, `altool`)         |
| `IOS_ASC_ISSUER_ID`   | issuer ID of the key                 | `upload` (`export.sh`, `altool`)         |
| `IOS_ASC_KEY_CONTENT` | content of the `AuthKey_<ID>.p8` file | `upload` (`export.sh`, `altool`)         |
| `APPLE_TEAM_ID`       | Apple team id                        | `upload` (`export.sh`)                   |
| `IOS_DISTRIBUTION_P12_BASE64` | the `.p12` of the own Apple Distribution certificate, base64 | `upload` (`keychain.sh`) |
| `IOS_DISTRIBUTION_P12_PASSWORD` | password of the `.p12` | `upload` (`keychain.sh`) |
| `IOS_PROFILE_APP_BASE64` | profile "Nixe App Store" of `dev.nixe.app`, base64 | `upload` (`keychain.sh`) |
| `IOS_PROFILE_SHARE_BASE64` | profile "Nixe Share App Store" of `dev.nixe.app.share`, base64 | `upload` (`keychain.sh`) |

## TestFlight workflow

`.github/workflows/testflight.yml` is started by hand (Actions > TestFlight > Run workflow) on `main` or
`release/next`. GitHub offers the start only once the file is on `main`.

- `version` and `archive` need no secrets: the version comes from GitVersion, the build number is the run number, and
  the unsigned archive is kept for 7 days as the artifact `nixe-ios-archive`. A pull request that changes the
  workflow, `scripts/ios/` or `src-tauri/gen/apple/` runs only these two, as does a manual run on another branch.
- `upload` signs, exports and uploads with `altool`. It needs the secrets of the table above and
  first fails with the names of the missing App Store Connect ones. Only the step of `keychain.sh create`
  gets the certificate and the profiles (wired in #1391); a step with `if: always()` removes the keychain. The macOS secrets of `release.yml` are not used.

A re-run keeps its build number, and App Store Connect takes each number once: re-run only a failed upload, else
start a new run. `src/testing/testflight-workflow.spec.ts` fails when another job or event could read a secret.

`archive` and `upload` run on `xcode-27` with Xcode 27.2 pinned (`DEVELOPER_DIR` and `xcode-select --switch`, as the
Tauri CLI runs the xcodebuild of `xcode-select -p`); `archive` also installs `llvm-tools` for swift-rs, and `upload`
builds nothing. A new default Xcode of the image changes nothing; `archive` prints the Xcode and the `iphoneos` SDK into the log. A newer Xcode is a pull request of its
own. The iOS 27 SDK of Xcode 27.2 meets the upload rule of App Store Connect (no warning 90725).

## Checks

- `cd src-tauri && cargo test` and `pnpm test` (desktop)
- `cargo check --target aarch64-apple-ios-sim` (iOS compiles)
- CI: `.github/workflows/ios.yml` builds the unsigned debug app for the simulator on `xcode-27` with the pinned Xcode 27.2 and `llvm-tools` (cargo cache key `xcode-27.2`; `testflight.yml` has no cargo cache), fails without `PlugIns/ShareExtension.appex`, starts `dev.nixe.app`, fails when it is not running 20 s later and uploads a screenshot (artifact `ios-simulator-screenshot`). It runs after the merge, on a pull request only for a change of the iPhone part or with the label `build:mobile`, and by hand ([when the phone builds run](releasing.md#when-the-phone-builds-run)). It is advisory (not a required check) and uses no secret.

## Measurements

- Debug simulator build (warm Rust cache, frontend build included): about 53 s; cold Rust build about 3 min.
- `Nixe.app` debug, simulator: 96 MB.
