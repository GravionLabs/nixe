# Android

How to build and run Nixe on Android. So far the project builds a debug app; there is no release
build, no signing and no token store yet. The token store is decided in
[ADR 0022](adr/0022-the-git-token-on-android.md); until it is there, no token is found (a public
repository clones) and storing one fails (`UnavailableStore` in `src-tauri/src/credentials.rs`).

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

## Debug build

- All ABIs, APK and AAB: `pnpm tauri android build --debug`
- One or two ABIs, APK only: `pnpm tauri android build --debug --apk --target aarch64 x86_64`
- The results are below `src-tauri/gen/android/app/build/outputs/`. A debug build has the frontend
  embedded and runs without the dev server: `adb install -r <apk>`.

## The committed project

`applicationId` is `dev.nixe.app` and `minSdk` 29 (Android 10, also `bundle.android.minSdkVersion`
in `tauri.conf.json`). `src-tauri/tests/android_project.rs` (`cargo test`, no SDK needed) checks
both and the two changes that the build needs on top of what `tauri android init` writes:

- `buildSrc/.../BuildTask.kt` calls `pnpm`. Init writes the name of the pnpm process, which is
  `pnpm-native` with pnpm 12 and is not on the `PATH`; set it back after a regeneration.
- `.cargo/config.toml` at the root of the repository points `RANLIB_<target>` of the four targets at
  `src-tauri/gen/android/ndk-ranlib.sh`. The vendored OpenSSL of `git2` calls `<target>-ranlib`, which
  the NDK has not shipped since r23. It is at the root because Gradle runs cargo from there.

## Desktop-only code

As on iOS: see [ios.md](ios.md#desktop-only-code). Code for desktop systems is behind `cfg(desktop)`
or a target section of `Cargo.toml`; Android is not `target_os = "linux"`.
