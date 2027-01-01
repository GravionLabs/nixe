# Auto update

Nixe updates itself from the latest GitHub release on the desktop. On [Android](#android) it only tells about a newer
release. [Release notes](#release-notes) are on every platform; the other sections are desktop only.

| Part | What it does |
| --- | --- |
| `HxUpdateService` (`@gravionlabs/helix-app`), `HxStatusUpdate` (its `/workbench` entry) | The state machine and the item in the status bar. |
| `updateBackend` (`core/updater/android-update.ts`), in `src/app/app.config.ts` | Connects the service to the Rust commands (`tauriUpdateBackend()` of `@gravionlabs/helix-tauri`, on Android the [release check](#android)). **Without it no update is ever found and no error is shown**; `app.config.spec.ts` guards it. In a browser (the demo build) it does nothing. |
| `tauri-plugin-helix` (Rust crate), registered in `src-tauri/src/lib.rs` | The commands `update_check` and `update_install` (download, verify, install, restart). It sets [`tauri-plugin-updater`](https://v2.tauri.app/plugin/updater/) up itself, so Nixe must not register that plugin too. |
| `core/updater/save-before-install.ts` (`HX_UPDATE_BEFORE_INSTALL`) | Saves the open note before the install. |

The crate is a Git dependency by tag. `helix-app`, `helix-tauri` and the tag in `src-tauri/Cargo.toml` always have the same
version; raise them together (`src-tauri/tests/it/updater.rs` fails otherwise).

## Use

- **Nixe → Check for Updates…** (macOS) or **Help → Check for Updates…**, the command palette, or the update item
  at the right of the status bar (it shows the running version next to it).
- A check runs **only** when you ask for it (Nixe never calls `HxUpdateService.start()`). Nixe makes no other network call to look for updates, not at startup and
  not on a timer. [Release notes](#release-notes) are read only when you open them.
- If a newer version exists, the update item shows `Update <version>`; its popover has the release notes and **Install and restart**. The package is
  downloaded and its signature is verified against `plugins.updater.pubkey` before it is installed. Unsaved text of
  the editor is written to disk before the installer starts, and the install is refused when it could not be saved (Windows quits the app when the installer runs).
- An error names the failed step ("Check for updates failed", "Update failed"). After a failed install the update
  stays known, so the update item (`Update failed, retry`) installs again without a new check.
- An RC build (`1.2.0-rc011`) shows the `RC` badge at its version and makes no automatic check; the manual check stays. The crate turns
  the updater off when the bundle identifier ends in `.rc`; the one of Nixe (`dev.nixe.app`) is the same in every build.
- On iOS the status bar is not rendered; the version is on the About page of the settings (group General).
- Pre-releases (`1.2.0-rc011`) are not offered to a stable install: the endpoint is `releases/latest`, which GitHub
  resolves to the newest non-pre-release.

## Android

The APK is installed by hand, so the Android app only tells that there is a newer release (#1627). It checks **only**
when you ask: **Check for updates** on the About page of the settings (group General), or *Check for updates…* in the
command palette. Never at startup and never on a timer.

- `AndroidUpdateBackend` feeds `HxUpdateService` from the command `android_release_check`: the Rust core reads
  `https://api.github.com/repos/GravionLabs/nixe/releases/latest` (the webview CSP does not allow the request) and
  compares its tag with the version of the app.
- `AndroidUpdateNotice` shows the result: a newer release as a notice with **Download APK** (opens the link to
  `Nixe_<version>_android_arm64.apk` in the browser), else *Nixe is up to date*, or why the check failed. The phone has
  no status bar.
- Nixe downloads and installs nothing; [install the APK](android.md#update) yourself.

## Release notes

*What's new* and the release notes (#1990), on every platform, with the view of Helix (`HxReleaseNotesService`,
#2212). `core/updater/release-notes-options.ts` holds its texts, the releases page and how a link is opened.

- At the first start with a newer version than the one stored in `lastSeenVersion` of `settings.json`, a notice names
  the new version and offers **What's new (from GitHub)**. It shows once per update. A first install stores the version
  and shows nothing; so does a downgrade. A headless `nixe export` neither shows it nor stores the version. The view
  reads and writes the setting through `lastSeenVersionStorage`.
- **What's new** opens the dialog *Release notes (from GitHub)* with the notes of every release after the version seen
  before, newest first.
- The command **Show release notes** (from GitHub), also a button under Settings → General → About, opens the same dialog
  with the recent releases.
- No request is made before the dialog is opened. Then `release_notes` of `tauri-plugin-helix` (permission
  `helix:allow-release-notes`, the repository is named in `lib.rs`) reads the newest 30 releases from
  `https://api.github.com/repos/GravionLabs/nixe/releases?per_page=30`, without drafts and pre-releases; older ones are
  on the releases page, which the dialog links to. Without a network the dialog says so.
- The notes are the release bodies git-cliff wrote, so `chore` entries are left out, as in `CHANGELOG.md`. Helix renders
  and sanitizes them, their links open in the system browser, and they stay English.

## Configuration

`src-tauri/tauri.conf.json`:

```json
"plugins": {
  "updater": {
    "pubkey": "<public key>",
    "endpoints": ["https://github.com/GravionLabs/nixe/releases/latest/download/latest.json"]
  }
}
```

`src-tauri/capabilities/desktop.json` grants `helix:allow-update-check` and `helix:allow-update-install` on macOS,
Windows and Linux. It does not grant `helix:default`, which also allows the storage commands of the crate.
`process:allow-restart` is for the restart after a language change; the updater restarts the app in Rust.

## Signing

Update packages are signed with a Tauri updater key pair. It is **not** the Apple certificate.

1. Generate it once: `pnpm tauri signer generate -w ~/.tauri/nixe.key` (choose a password).
2. Put the content of `nixe.key.pub` into `plugins.updater.pubkey`. The repository holds the public key of the
   releases, so steps 1 to 3 are needed only for a new key (see [Rotating the key](#rotating-the-key)).
3. Set the secrets in the environment `signing` ([releasing.md](releasing.md#signing-environment)):
   `gh secret set TAURI_SIGNING_PRIVATE_KEY --env signing --repo GravionLabs/nixe < ~/.tauri/nixe.key` and
   `gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD --env signing --repo GravionLabs/nixe`.
4. Keep the private key and its password in the password manager. Never commit them.

`createUpdaterArtifacts` is set only in `src-tauri/tauri.release.conf.json`. The release build adds it with
`--config src-tauri/tauri.release.conf.json`, so `tauri dev` and local builds need no key. Only a push to `main` gets
the two secrets, and the job fails when `TAURI_SIGNING_PRIVATE_KEY` is missing. `tauri-action` then uploads the
signed packages (`*.sig`) and `latest.json` with the installers to the release.

The app reads `releases/latest/download/latest.json`. The package URLs inside it name their own release,
`releases/download/v<version>/<file>`, so a `latest.json` read earlier keeps matching its signatures after a newer
release is out. `tauri-action` builds these URLs only when it gets `tagName` besides `releaseId`; without it they point to
`releases/latest/download/`. The builds upload into a draft release whose tag does not exist yet, so the URLs work only
once the release is published. The `checksums` job of `release.yml` fails when `latest.json` has no platform or a URL
elsewhere, and `publish-release` fails, before it tags and publishes, when it lacks one of `darwin-aarch64`,
`darwin-x86_64`, `linux-x86_64` and `windows-x86_64` or a package it names is not attached with its `.sig`; the release
then stays a draft without a tag ([releasing.md](releasing.md#order-of-a-release)). The release is a draft until all its
files are checked, so the app never reads a `latest.json` of a release whose packages are still being built.

### Rotating the key

Installed apps trust the old public key only. After a change of `pubkey` they cannot verify a new release, so
rotate it only together with a release that every user installs by hand, or keep the old key.

## Manual test of an update

CI cannot run a real update, and a broken updater cannot be repaired by an update. So test before a release that changes
the updater, `tauri-plugin-helix` or the helix packages, on macOS, Windows and Linux. An update is run by the **installed**
version: the test needs an installed build that has the change and a release that is newer than it.

Build the app under test from the branch with a version below the latest release:

```sh
pnpm tauri build --config '{"version":"0.0.1"}'
```

(PowerShell: put `{"version":"0.0.1"}` into a file and pass its path.) It needs no signing key: the key signs the packages
of the release, and the public key in `tauri.conf.json` verifies them. It replaces an installed Nixe and uses its settings.

1. Install the build: macOS the `.app` from the `.dmg` into **Applications**, Windows the NSIS installer, Linux the `.AppImage`
   in a folder you can write to. Start it. The status bar shows `0.0.1`, and no check runs by itself.
2. Run **Check for Updates…**. The item shows `Update <version>`, its popover the release notes.
3. Disconnect from the network and choose **Install and restart**: the item shows `Update failed, retry`. Connect again.
4. Type into a note and at once choose the item again: the download runs, Nixe restarts by itself, the status bar
   shows the new version and the note has the typed text.
5. Per platform: macOS shows one Dock icon after the restart, not two; on Windows the installer closes the app and starts it
   again; on Linux the `.AppImage` file itself was replaced.

The update installs the latest release, which may still have the old updater. It is the build `0.0.1` that was tested.
For the RC build, repeat steps 1 and 2 with `{"version":"0.0.1-rc001"}` (Windows: `--bundles nsis`): the `RC` badge shows, and the manual check finds the
release.
