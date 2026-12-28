# Android

How to build and run Nixe on Android. The project builds a debug app and a release APK
([Release build](#release-build)); there is no store build.

## Platform

The frontend detects Android from the user agent (`detectPlatform` in
`core/appearance/appearance-core.ts`; checked before Linux, which the WebView names too). The
platform is `android`: the app always gets the phone layout ([frontend/README.md](frontend/README.md#phone-layout))
and the phone text size, at any width. `data-platform` is `android`, a `mobile` platform kind of Helix.
What Android shares with iOS as a phone app without a folder picker asks `isMobileOs()`.

## First start

There is no folder picker, so `Open folder` and the other actions that need one are not offered. The
start page shows *Clone vault* as its main action: the vault is cloned into the app's storage, with
the repository URL alone. The start page and the drawer list these device vaults in place of recent
vaults. Vault profiles are only listed. A private repository needs a token
([Sign-in and token](#sign-in-and-token)).

## Views

The drawer and the note bar offer the views as on iOS ([ios.md](ios.md#views)). The tab count of the
note bar opens the tab overview: every open tab with its title and type, a tap shows one, each has a
close action, and *Close all* closes every tab once its text is written; a tab whose text cannot be
written stays open ([ios.md](ios.md#tabs), #1667).

The note bar is the one of iOS ([ios.md](ios.md#note-bar)): one row from a width of 360 px, the common
width of an Android phone, with buttons of at least 44 px; below that it wraps. Its *…* menu holds
*Find in note or PDF*, which works in the editor too ([ios.md](ios.md#note-bar), #1870).

## Sign-in and token

The Git token is kept as [ADR 0022](adr/0022-the-git-token-on-android.md) decides, one per remote
host:

- `TokenStorePlugin.kt` and `TokenStore.kt` (`gen/android/app/src/main/java/dev/nixe/app/`) encrypt it with a
  non-exportable AES-256-GCM key of the Android Keystore (alias `dev.nixe.app.git`), with service and
  host as associated data. The ciphertext is one file per host in `noBackupFilesDir`: private to the
  app, left out of backups and device transfers, written atomically (`AtomicFile`).
- `credentials/android.rs` is the `TokenStore` over that plugin. A call that does not answer in 15 s
  fails.
- The webview cannot call the plugin: its Rust side rejects every `plugin:token-store|…` command. It
  has the same three commands as everywhere (`git_token_status`, `_set`, `_delete`), none of which
  returns a token.
- An entry that cannot be decrypted (the key is gone or invalid) counts as no token, so Nixe asks
  for a new one. Uninstalling the app deletes key and tokens.

To check it on an emulator: store a token for a host, stop and start the app
(`adb shell am force-stop dev.nixe.app`); the host still shows as signed in.

## Sync

As on iOS ([ios.md](ios.md#sync)): a sync starts when a vault opens or the app becomes visible, and
when the app is hidden the open notes are saved (always, whatever the sync settings) and one sync
starts at once (`autoSyncOnQuit`). There is no guaranteed background sync.

## Backup

Android copies nothing of Nixe: no cloud backup and no device-to-device transfer, neither of the
vaults and the share queue nor of the settings and the token. Git sync is the backup of a vault, so
push before uninstalling or changing phones; on a new phone, clone the vault and sign in again.

- `android:allowBackup="false"` and `android:fullBackupContent="false"` cover Android 10 and 11.
- From Android 12 on, `allowBackup` does not stop a device-to-device transfer on every device, so
  `res/xml/data_extraction_rules.xml` excludes every domain from both.

## Log file

Nixe writes `nixe.log` to `logs` in its data directory, private to the app, with the levels, the
rotation (at most 8 MB) and the content rules of the desktop ([logging.md](backend/logging.md)). It is
in no backup ([Backup](#backup)), and uninstalling the app removes it. Settings → General → About shows it
and copies its end. A debug build also writes the lines to logcat; on the emulator read the file with

```sh
adb shell run-as dev.nixe.app cat logs/nixe.log
```

## Share to Nixe

*Share → Nixe* in another app takes `text/plain` and `image/*`, one item or several (#1536). The
app opens as it is, with no view of its own for the share. What is shared goes into the share queue
of [links.md](links.md#share-from-ios), which the core saves into the open vault; without a vault
the entries wait.

| Shared | Entry | Becomes |
|---|---|---|
| a text that is one `http(s)` URL | `link`, titled after `EXTRA_SUBJECT` | a link note |
| any other text | `text`, with `EXTRA_SUBJECT` as subject | a note in the capture inbox |
| images | one `image` entry each, in the order shared | a file in the inbox |

A text shared along with images is not kept.

- The filter for `SEND` and `SEND_MULTIPLE` is on `MainActivity`, outside the
  `tauri-file-associations` block that `tauri android init` regenerates.
- `ShareTarget.kt` and its writer `ShareQueue.kt` write the queue, `share-queue/` in the app's private storage (`Context.dataDir`,
  which is Tauri's `app_data_dir`). An image is copied there first, then its entry is written as
  `.partial` and renamed, so the core never reads half of one.
- It runs in `onCreate` (not for a recreated activity) and `onNewIntent`, and replaces the intent,
  so one share is queued once, also after Android ended the process or from the recent apps.
- On the main thread it only reads the intent and opens each image (`openAssetFileDescriptor`,
  with its name); the copy runs on a writer thread of its own, one share after the other in the
  order they came, so the app starts at once however many images arrive (#1629). The read grant of
  the URIs belongs to the activity and ends when it is finished, e.g. by Back right after sharing,
  while the copy may still run; a stream opened before stays readable, so the images are opened
  while the grant holds and the writer reads only the open streams, closing each when the share is
  written. A provider that delivers slowly while copying delays the entries, not the app; one that
  only opens a photo once it has downloaded it from the cloud delays the start by that time.
- The core reads the queue when a vault opens and when the activity resumes. Android reports the
  latter as `WindowEvent::Resumed`, not as `RunEvent::Resumed`. As the copy may still run then, the
  writer calls the core when a share is written (`ShareTarget.shareQueued`, a JNI function of the
  core in `links/share/clip.rs`), which reads the queue again. One run at a time
  (`links::share::RUN`) and an entry that is renamed into place only once complete keep a share from
  being saved twice or half.

Every app can send this intent, so what it carries is not trusted:

- only `content://` streams with an image MIME type are read, never a `file://` path, and none of a
  provider of Nixe itself;
- at most 50 MB per image, 100 images per share and 500 MB waiting in the queue; what is over is
  skipped with a line in logcat (tag `ShareTarget`), as is a stream that cannot be read.

To check it on an emulator:

```sh
adb shell am start -a android.intent.action.SEND -t text/plain \
  --es android.intent.extra.TEXT https://example.org -n dev.nixe.app/.MainActivity
```

For images share from the Files app: `am start` grants no access to a URI in an extra.

The manual check of the copy off the main thread (#1629), on a device with a vault open: select 50
large photos in the Files or Photos app and share them to Nixe. The app shows its view at once and
answers taps while the copy still runs; no "app not responding" dialog appears;
once the copy ends, the inbox holds the 50 images, each once, without leaving the app or opening
the vault again. Then share the 50 photos again and press Back at once, back to the app that
shared them: logcat (tag `ShareTarget`) shows no `SecurityException`, and on the next start of Nixe
the inbox holds the 50 images of the second share as well.

## Photo to inbox

The file chooser of the WebView (wry, `RustWebChromeClient.onShowFileChooser`) opens the camera for
an input with `capture` and the gallery or files picker without it, never both. So on Android
*Photo to inbox* asks first, in a sheet: *Take photo* or *Choose photos*
([capture.md](capture.md#photos-from-the-phone)).

- *Take photo* sets `capture="environment"` on the file input for that one click.
- `AndroidManifest.xml` has a `<queries>` entry for `android.media.action.IMAGE_CAPTURE`. Without it
  Android 11 and higher hide the camera app from wry, which then opens the picker instead, with no
  message.
- The app declares no `CAMERA` permission, and `ACTION_IMAGE_CAPTURE` needs none then. A declared one
  would have to be granted first.
- wry hands the camera a file in the app's external files (`Pictures/`) and does not delete it, so
  the full-size original of every taken photo stays there until the app is removed.

## Back

The back button and the back gesture do the first of these that applies:

1. a dialog is open: the topmost one closes, as with *Escape*. A dialog that is busy (a running
   clone, a vault being created) stays open, and one with unsaved input asks first. The zoom of a
   diagram is such a dialog;
2. the drawer is open: it closes;
3. the note sheet, the sync sheet, the tab overview or the sheet of *Photo to inbox* is open: it closes;
4. the settings show: from a page to the list, from the list out of the settings;
5. a tab other than a note shows (image, base, book, graph, …): it closes, as with its close button, and
   the tab before it shows (the one after it when others follow);
6. there is a previous note: it shows;
7. else the app ends: from the start page or the first note with nothing open. The open notes are
   written first; while one cannot be written (a failed write, a conflict), the app stays open.

An open menu does not close with back (it closes with *Escape*). `MobileShellComponent`
registers the listener (`onBackButtonPress` of `@tauri-apps/api/app`) on Android only; the order is its
`systemBack()`. `exit(0)` of `tauri-plugin-process` needs the plugin, registered on Android in
`lib.rs`, and `capabilities/android.json`.

## Edge-to-edge and keyboard

The activity is edge-to-edge (`enableEdgeToEdge()`, enforced by targetSdk 36), and WebView does not
tell the page enough to keep clear of the system bars and the keyboard. Measured on the API 36
emulator (WebView 133, gesture navigation) without native handling:

- `env(safe-area-inset-top)` is the status bar height, `env(safe-area-inset-bottom)` is 0 although the
  navigation bar covers the page;
- the soft keyboard changes neither `window.innerHeight` nor `visualViewport.height`, also with
  `interactive-widget=resizes-content`: it covers the note.

So `MainActivity.kt` puts the system bars, the display cutout and the keyboard on the parent of the
WebView as padding and consumes the insets. The WebView is as high as the space between them, the
page's `env(safe-area-inset-*)` values are 0, and the strips behind the bars show the window
background. Android 10 reports the keyboard only with `windowSoftInputMode="adjustResize"`
(`AndroidManifest.xml`).

On Android 10 (API 29) the padding was checked with a test page: the WebView 74 of the emulator
image cannot run the app itself (`Uncaught SyntaxError` in the bundle, a blank page). A device
needs an updated Android System WebView.

For the page the keyboard is therefore a lower window:

- `KeyboardService` reads it as open while a text field has the focus and the visual viewport is more
  than 100 px lower than the highest one seen at this width. The note bar hides, as on iOS.
- The editor with the focus scrolls its caret back into view.

`src/index.html` has `interactive-widget=resizes-content` for browsers on Android. WebKit (iOS)
ignores it and logs a `console.error` that says so, which the end-to-end tests let pass
(`e2e/fixtures.ts`).

## System bars

The icons of the status and navigation bar follow the light or dark theme of the app (the *Theme*
setting), also when it differs from the system's.

- `SystemBarsPlugin.kt` (`gen/android/app/src/main/java/dev/nixe/app/`) has one command,
  `setStyle({ dark })`: it sets the color of the icons and the window background, which shows behind
  the bars.
- `system_bars.rs` registers it as the Tauri plugin `system-bars`. Tauri forwards
  `plugin:system-bars|setStyle` of the webview to it; `capabilities/android-system-bars.json` allows
  that command alone, declared in `build.rs`.
- `AppearanceService` calls it on Android at the start and whenever the effective dark state
  changes.
- The window background of `themes.xml` (`values/`, `values-night/`) is the app's light or dark
  background (`colors.xml`), so the start does not flash. Until the frontend runs, it and the icons
  follow the system. A CSS theme that changes the background does not change the window's.

## Install from the release

Every release has a signed APK for arm64 phones with Android 10 or later: `Nixe_<version>_android_arm64.apk`.

1. Download the APK of the [latest release](https://github.com/GravionLabs/nixe/releases/latest) and its
   `SHA256SUMS`, and check it on a computer: `sha256sum -c SHA256SUMS --ignore-missing`.
2. Compare the certificate: `apksigner verify --print-certs Nixe_<version>_android_arm64.apk` must show
   `Signer #1 certificate SHA-256 digest` with the fingerprint of [Verify the APK](#verify-the-apk).
3. Open the APK on the phone. Android asks to allow installing unknown apps for the browser or file
   manager that opens it; allow it for that app, then install.

## Update

Install the APK of the newer release over the installed app, as above. The vaults stay, since the
update is signed with the same key. A debug build (`pnpm tauri android build --debug`, `adb install`)
is signed with another key: uninstall it first, which deletes its vaults (push them before).

**Check for updates** on the About page of the settings (or in the command palette) tells whether there is a newer
release and links to its APK; Nixe never checks on its own and installs nothing
([updater.md](updater.md#android), #1627).

## File tree

A long press (half a second) on an entry of the file tree opens its menu, the one a right click opens
on the desktop: rename, delete, folder role and the rest (`features/sidebar/long-press.ts`). The Android WebView sends
`contextmenu` for a long press itself; the menu opens once, whichever of the two comes first.
A finger does not drag rows: **Move to…** in the menu moves a file or folder, with a folder chooser
([editor.md](frontend/editor.md#creating-renaming-and-deleting-notes)).

## Desktop-only views and actions

The phone does not have these; [Views](#views) says where the other views are.

- **Graph and local graph.**
- **Mind maps**: of a note, a folder's note and a search.
- **Scripts, Skills and the terminal panel**, with the script commands and buttons.
- **Related notes.** The note sheet has the outline, the links and the properties of the desktop's right
  panel only; *Toggle related notes panel* in the command palette shows nothing.
- **Views of plugins** ([plugins.md](plugins.md#views)).
- **Splits**: *Split tab to the right*, *Merge the split panes* and *Focus the other pane*.

## Limits against the desktop app

- No folder picker: vaults live in the app's storage only, and no folder can be added to a workspace.
- No PDF tab, no app actions and no status bar.
- No tab bar: the tab count of the note bar opens the tab overview ([Views](#views)). The app keeps up
  to 50 tabs; at that limit, opening a note or a view closes the tab shown longest ago that has no
  unsaved text ([state-management.md](frontend/state-management.md), #1622).
- Vault profiles can be listed, not managed.
- No command line, native menu or single instance ([Desktop-only code](#desktop-only-code)).
- No guaranteed background sync (see [Sync](#sync)).
- No store build: a signed APK only ([Release build](#release-build)).
- Git over HTTPS trusts all system CAs, also those the user disabled in Android's settings, and no
  user-installed CA: Nixe brings its own OpenSSL and builds a bundle of the system CA files at every
  start (`src-tauri/src/android_tls.rs`).

## Setup

1. Install Android Studio, or only the command-line tools, and a JDK 17 (`JAVA_HOME`; the Gradle of
   the project does not run on JDK 25).
2. In the SDK Manager install: Android SDK Platform 36, Build-Tools, Platform-Tools, the NDK (side
   by side; built with 29.0.14206865), and for an emulator the Emulator and an x86_64 system image.
3. Export the paths, e.g.

   ```sh
   export ANDROID_HOME="$HOME/Android/Sdk"
   export NDK_HOME="$ANDROID_HOME/ndk/29.0.14206865"
   ```

4. Rust targets: `rustup target add aarch64-linux-android x86_64-linux-android`. A build without
   `--target` builds all four ABIs and needs `armv7-linux-androideabi` and `i686-linux-android` too.
   They are not in `rust-toolchain.toml`, so CI does not download them for every job.
5. `pnpm install`
6. `pnpm tauri android init` generated `src-tauri/gen/android`, which is committed. It is only run
   again to regenerate the project; see [The committed project](#the-committed-project).

## Run

- Emulator: create an x86_64 device in the Device Manager, start it (`emulator -avd <name>`), then
  `pnpm tauri android dev`. It builds, installs and starts the app with the dev server.
- Device over USB: enable Developer options and USB debugging, connect it, accept the computer on
  the device (`adb devices` lists it), then `pnpm tauri android dev`. When the device cannot reach
  the dev server, `pnpm tauri android dev --host` serves it on the LAN address of the computer
  (Tauri sets `TAURI_DEV_HOST`, `pnpm run start:tauri` binds to it); both must be on the same
  network.

## Gradle cache in CI

The jobs `android (debug build)` (`android.yml`) and `android` (`release.yml`) restore
`~/.gradle/caches` and the wrapper distribution (`~/.gradle/wrapper`) with
`gradle/actions/setup-gradle` (`cache-provider: basic`), so a run does not download the dependencies
from Maven Central and the Gradle Plugin Portal again, which refuse several runs at once with `429`
(#1697).

- Only `release/next` (`android.yml`) saves the cache; pull requests only restore it. `release.yml` saves none
  (#1872, [releasing.md](releasing.md#caches)): a release run on `main` finds no cache of `release/next` and downloads
  the dependencies. `android.yml` runs on a push to `release/next` for every change of the app
  (#1608, [when the phone builds run](releasing.md#when-the-phone-builds-run)), so the Gradle and the cargo cache are saved by the first push that changes them; when GitHub
  has evicted the cache (unused for 7 days, or over the limit of the repository), start it by hand:
  `gh workflow run android.yml --ref release/next`.
- The key is a hash of the Gradle files (`*.gradle*`, `gradle-wrapper.properties`), so a change to one
  starts with an empty cache until a saving run. A dependency that only comes with a new Tauri plugin
  does not change the key: it is downloaded on every run until a Gradle file changes.
- The job summary and the log of *Post Run gradle/actions/setup-gradle* show whether an entry was
  restored.
- In CI, Gradle takes the artifacts of Maven Central from Google's mirror,
  `https://maven-central.storage-download.googleapis.com/maven2/`, first (#1933). Maven Central refused the
  GitHub runners with `429` for hours, and Gradle asks the next repository only when an artifact is missing
  (`404`), not when a repository refuses. Maven Central and the Plugin Portal stay behind the mirror as the
  fallback. Both jobs copy `scripts/android/maven-mirror.init.gradle.kts` into `~/.gradle/init.d` before the
  build; it covers `buildSrc`, the `buildscript` classpaths and all projects, the Tauri plugins included. A
  local build does not install it and uses the same repositories as before. The step *Show where Gradle took
  Kotlin 2.0.21 from* of `android (debug build)` prints the URLs of those downloads.
- The artifacts are not checked against checksums of our own (no `gradle/verification-metadata.xml`). The
  dependencies of the Tauri plugins change with `Cargo.lock` and `aapt2` differs per operating system, so
  every such update would break the Android build, and with it the release, until somebody has regenerated
  the file on a machine with the Android SDK. The mirror is run by Google, which the build already trusts
  for the Android Gradle plugin and the AndroidX libraries, and is read over HTTPS.
- Both jobs build through `scripts/android/build-with-retry.mts` (#1933). When the build fails and its
  output shows that a repository answered a download with `429` or a `5xx` status, the whole Tauri command
  runs again: at most 3 attempts, after 60 s and then 180 s, each repeat with a `::warning::`. `cargo`
  finds the finished build in `target/` and Gradle keeps what it has downloaded. Any other failure (a
  compile error, a `404`, a wrong checksum) ends the step after the first attempt. Rerun the job by hand
  only when all attempts failed.

## Gradle wrapper

- `gradle-wrapper.properties` pins the distribution with `distributionSha256Sum`; the wrapper refuses a
  download with another checksum.
- Both jobs run `gradle/actions/wrapper-validation`, which fails on a `gradle-wrapper.jar` that Gradle did
  not publish.
- Renovate updates the Android Gradle plugin, Kotlin and the androidx libraries (`gradle` in
  `.github/renovate.json5`), not the wrapper: it is not allowed to run the wrapper command, without which an
  update keeps the old checksum (#1969).
- A person raises the wrapper by hand, and has to notice a new Gradle release, a security fix included. In
  `src-tauri/gen/android/gradle/wrapper/`:
  - Change `distributionUrl` and `distributionSha256Sum` of `gradle-wrapper.properties` together. The
    checksum is the one of the `-bin.zip` of that version on
    [gradle.org/release-checksums](https://gradle.org/release-checksums/).
  - Replace `gradle-wrapper.jar` when Gradle publishes a new one.

## Debug build

- All ABIs, APK and AAB: `pnpm tauri android build --debug`
- One or two ABIs, APK only: `pnpm tauri android build --debug --apk --target aarch64 x86_64`
- The results are below `src-tauri/gen/android/app/build/outputs/`. A debug build has the frontend
  embedded and runs without the dev server: `adb install -r <apk>`.

## Kotlin unit tests

JVM unit tests in `src-tauri/gen/android/app/src/test/java/dev/nixe/app/` run the Kotlin code of the
[token store](#sign-in-and-token) and of the [share target](#share-to-nixe) without a device or an emulator
(#1952). What needs Android is outside the code under test:

| Tested | Android part, behind it |
|---|---|
| `TokenStore.kt`: the file format and the commands | `TokenStorePlugin.kt`: the Keystore keys, the files (`AtomicFile`), the log, the plugin calls |
| `ShareQueue.kt`: the queue entries and the size limits | `ShareTarget.kt`: the `Intent`, the content resolver, the log, the writer thread |

The Gradle project needs files that a build writes and Git does not hold, so build once first, then run the
tests of the arm64 debug variant (with `JAVA_HOME`, `ANDROID_HOME` and `NDK_HOME` of [Setup](#setup)):

```sh
pnpm tauri android build --debug --target aarch64
cd src-tauri/gen/android && ./gradlew :app:testArm64DebugUnitTest
```

The report is `app/build/reports/tests/testArm64DebugUnitTest/index.html`. CI runs the same task in
`android (debug build)` after the build, on every run of that job, through `build-with-retry.mts` like the build
([Gradle cache in CI](#gradle-cache-in-ci)).

They do not cover the real Keystore (the non-exportable key, a lost key), `AtomicFile` and
`noBackupFilesDir`, nor the reading of the `Intent`: the content resolver, the check of each shared URI, the
image names and the read grant. Check those on a device or an emulator.

## Release build

The release APK is built for arm64 only, minified by R8:

```sh
pnpm tauri android build --apk --target aarch64
```

Gradle never signs: `app/build.gradle.kts` has no signing config, and the result is always
`app-universal-release-unsigned.apk`, which no device installs.

### Signing

The `android` job of `release.yml` signs after the build, in the step *Sign the APK*. It alone gets the
keystore and the passwords, and it runs only tools of the SDK (build-tools 36.0.0), so no install script,
cargo build script or Gradle plugin sees them:

1. It decodes the keystore into the temporary directory of the runner (and removes it when the step ends).
2. `zipalign -f -P 16 4` aligns the APK (before signing: a later change breaks the signature).
3. `apksigner sign` signs it; the passwords are passed as `env:` references, not on the command line.

The next step checks the certificate. Keystore and passwords never go into the repository.

To sign a local build with a throwaway key, outside the repository:

```sh
keytool -genkeypair -keystore <dir>/release.jks -alias nixe -keyalg RSA -keysize 2048 -validity 30
tools="$ANDROID_HOME/build-tools/36.0.0"
"$tools/zipalign" -f -P 16 4 \
  src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk <dir>/aligned.apk
"$tools/apksigner" sign --ks <dir>/release.jks --out <dir>/nixe.apk <dir>/aligned.apk
"$tools/apksigner" verify --print-certs <dir>/nixe.apk
```

An update installs over the app only when it is signed with the same key.

### Verify the APK

The release APKs are signed with the key of [releasing.md](releasing.md#android-signing). Its
certificate has this SHA-256 fingerprint (also the repository variable `ANDROID_CERT_SHA256`):

```text
859ca8dc5c8d8b214615e96d2ff67d494e09a79ce6622c1a07145b44a33a2652
```

`apksigner verify --print-certs <apk>` prints it as `Signer #1 certificate SHA-256 digest`. An APK
with another fingerprint does not come from a Nixe release.

The version code follows the app version: the Tauri CLI writes it from `version` of
`tauri.conf.json` as `major*1000000 + minor*1000 + patch` (1.36.0 is 1036000), so a later release
always has a higher code. `bundle.android.versionCode` stays unset.

## The committed project

`applicationId` is `dev.nixe.app` and `minSdk` 29 (Android 10, also `bundle.android.minSdkVersion`
in `tauri.conf.json`). `src-tauri/tests/it/android_project.rs` (`cargo test`, no SDK needed) checks
both, that Gradle does not sign, the version code ([Release build](#release-build)), the checksum of the
Gradle distribution and the two changes that the build needs on top of what `tauri android init` writes.
After a regeneration, check that `distributionSha256Sum` is still set.

- `buildSrc/.../BuildTask.kt` calls `pnpm`. Init writes the name of the pnpm process, which is
  `pnpm-native` with pnpm 12 and is not on the `PATH`; set it back after a regeneration.
- `app/build.gradle.kts` sets the Kotlin target with `kotlin { compilerOptions { jvmTarget } }`: Kotlin 2.4 turned
  the `kotlinOptions` block that `tauri android init` writes into an error. Kotlin 2.4.20 supports Gradle 7.6.3 to
  9.7.0 and the Android Gradle plugin 8.5.2 to 9.3.1 (kotlinlang.org, Gradle configure project), so the wrapper
  (8.14.3) and the plugin (8.11.0) stay; set it again after a regeneration.
  The Gradle scripts of the Tauri plugins use the same block until `tauri-plugin-dialog` 2.8, `-fs` 2.7 and `-opener` 2.7
  (a build of Kotlin 2.4 with older ones fails), so keep `Cargo.lock` at or above them.
- `.cargo/config.toml` at the root of the repository points `RANLIB_<target>` of the four targets at
  `src-tauri/gen/android/ndk-ranlib.sh`. The vendored OpenSSL of `git2` calls `<target>-ranlib`, which
  the NDK has not shipped since r23. It is at the root because Gradle runs cargo from there.

## Desktop-only code

As on iOS: see [ios.md](ios.md#desktop-only-code). Code for desktop systems is behind `cfg(desktop)`
or a target section of `Cargo.toml`; Android is not `target_os = "linux"`.
